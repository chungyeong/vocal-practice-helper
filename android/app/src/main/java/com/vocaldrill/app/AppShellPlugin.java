package com.vocaldrill.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * App shell behaviour the WebView cannot provide: hardware BACK, keep-screen-on, WebView overscroll, a text shared to
 * the app and the clipboard.
 * BACK goes to the web app as the window event "vocaldrill:back" once the web app reports its handler ready;
 * before that, and whenever the web app has nothing to go back to, the task moves to the background.
 * A text shared to the app (ACTION_SEND of text/plain, redesign §7 R2-2) is kept, one at a time, until the web app
 * takes it; the window event "vocaldrill:share" tells the web app once it reports its share handler ready.
 * An audio or video file shared to the app (ACTION_SEND of audio/* or video/*, redesign §7 R2-2b) is copied, off the UI
 * thread, into the cache folder "shared" and kept the same way; a newer share of either kind replaces the kept one. A
 * video past the size limit gives its sound track, taken out with no new encoding, marked "audioOnly".
 */
@CapacitorPlugin(name = "AppShell")
public class AppShellPlugin extends Plugin {

    // Written from the plugin call thread, read on the UI thread when BACK is pressed.
    private volatile boolean backHandlerReady = false;
    // Written from the plugin call thread, read on the UI thread when a share arrives.
    private volatile boolean shareHandlerReady = false;
    // The one share the web app has not taken: a newer share replaces it on the UI thread, a take on the plugin call
    // thread empties it as it reads it, so no share is lost or handed over twice.
    private final AtomicReference<String> sharedText = new AtomicReference<>(null);
    private final AtomicReference<JSObject> sharedFile = new AtomicReference<>(null);
    // Each share's number: a copy that ends after a newer share arrived keeps nothing.
    private final AtomicLong shareCount = new AtomicLong(0);
    private final ExecutorService copier = Executors.newSingleThreadExecutor();
    // Guards a share's number with its slots, so a copy that ends as a newer share arrives cannot keep its file.
    private final Object shareLock = new Object();
    // The app takes no song file larger than this (app-runtime MAX_SOURCE_BYTES); a copy stops one byte past it.
    private static final long MAX_SHARED_FILE_BYTES = 50L * 1024 * 1024;
    private static final String SHARED_FOLDER = "shared";

    @Override
    public void load() {
        bridge.getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
        getActivity().getOnBackPressedDispatcher().addCallback(
            getActivity(),
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (backHandlerReady) {
                        bridge.triggerWindowJSEvent("vocaldrill:back");
                    } else {
                        getActivity().moveTaskToBack(true);
                    }
                }
            }
        );
    }

    // The intent the activity was created with (load() hands it over) and every later one of the singleTask activity.
    @Override
    protected void handleOnNewIntent(Intent intent) {
        keepShare(intent);
    }

    /**
     * Keeps the text of a share and tells the web app. The activity's intent becomes a launch without the share, so a
     * recreated activity does not hand it over again. A share without EXTRA_TEXT keeps nothing.
     */
    private void keepShare(Intent intent) {
        try {
            if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
                return;
            }
            getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
            String type = intent.getType();
            if (type != null && (type.startsWith("audio/") || type.startsWith("video/"))) {
                Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
                if (uri != null) {
                    keepSharedFile(uri, type);
                }
                return;
            }
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text == null) {
                return;
            }
            synchronized (shareLock) {
                shareCount.incrementAndGet();
                sharedFile.set(null);
                sharedText.set(text.toString());
            }
            announceShare();
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The shared text could not be kept", error);
        }
    }

    /**
     * Copies a shared file into the cache folder "shared" off the UI thread, then keeps its path, name and type and tells
     * the web app. Older copies are removed first. A video past the size limit keeps its sound track as "audioOnly"; any
     * other file past it, or a video whose sound cannot be taken, keeps only its name and "tooLarge"; a file that cannot
     * be read keeps nothing.
     */
    private void keepSharedFile(Uri uri, String type) {
        long share;
        synchronized (shareLock) {
            share = shareCount.incrementAndGet();
            sharedText.set(null);
            sharedFile.set(null);
        }
        String name = displayName(uri);
        copier.execute(() -> {
            try {
                copySharedFile(uri, type, name, share);
            } catch (RuntimeException error) {
                Logger.error(getLogTag(), "The shared file could not be kept", error);
            }
        });
    }

    // The copy of keepSharedFile, on the copier thread. A video past the limit gives its sound track instead (R2-2b).
    private void copySharedFile(Uri uri, String type, String name, long share) {
        File folder = new File(getContext().getCacheDir(), SHARED_FOLDER);
        File[] old = folder.listFiles();
        if (old != null) {
            for (File file : old) {
                file.delete();
            }
        }
        if (!folder.isDirectory() && !folder.mkdirs()) {
            Logger.error(getLogTag(), "The shared file folder could not be made", null);
            return;
        }
        File target = new File(folder, "share-" + share);
        JSObject kept = new JSObject();
        kept.put("name", name);
        kept.put("type", type);
        boolean pastLimit;
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream out = new FileOutputStream(target)) {
            if (in == null) {
                throw new IOException("no stream");
            }
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > MAX_SHARED_FILE_BYTES) {
                    break;
                }
                out.write(buffer, 0, read);
            }
            pastLimit = total > MAX_SHARED_FILE_BYTES;
        } catch (IOException | RuntimeException error) {
            target.delete();
            Logger.error(getLogTag(), "The shared file could not be copied", error);
            return;
        }
        if (!pastLimit) {
            kept.put("path", target.getAbsolutePath());
        } else {
            target.delete();
            target = new File(folder, "share-" + share + ".m4a");
            if (type.startsWith("video/") && takeSoundTrack(uri, target)) {
                kept.put("path", target.getAbsolutePath());
                kept.put("name", soundName(name));
                kept.put("type", "audio/mp4");
                kept.put("audioOnly", true);
            } else {
                target.delete();
                kept.put("tooLarge", true);
            }
        }
        synchronized (shareLock) {
            if (shareCount.get() != share) {
                target.delete();
                return;
            }
            sharedFile.set(kept);
        }
        getActivity().runOnUiThread(this::announceShare);
    }

    /**
     * Writes the first sound track of a video into an MP4 audio file as it is, with no new encoding, and says whether it
     * did: false for a video with no sound track, one the muxer cannot take, or a sound track past the size limit.
     */
    private boolean takeSoundTrack(Uri uri, File target) {
        MediaExtractor extractor = new MediaExtractor();
        MediaMuxer muxer = null;
        boolean started = false;
        try {
            extractor.setDataSource(getContext(), uri, null);
            MediaFormat format = null;
            for (int index = 0; index < extractor.getTrackCount() && format == null; index++) {
                MediaFormat candidate = extractor.getTrackFormat(index);
                String mime = candidate.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    extractor.selectTrack(index);
                    format = candidate;
                }
            }
            if (format == null) {
                return false;
            }
            muxer = new MediaMuxer(target.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int track = muxer.addTrack(format);
            muxer.start();
            started = true;
            int size = format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE) ? format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE) : 0;
            ByteBuffer buffer = ByteBuffer.allocate(Math.max(size, 256 * 1024));
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long total = 0;
            int read;
            while ((read = extractor.readSampleData(buffer, 0)) >= 0) {
                total += read;
                if (total > MAX_SHARED_FILE_BYTES) {
                    return false;
                }
                int flags = (extractor.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                info.set(0, read, extractor.getSampleTime(), flags);
                muxer.writeSampleData(track, buffer, info);
                extractor.advance();
            }
            return total > 0;
        } catch (IOException | RuntimeException error) {
            Logger.error(getLogTag(), "The sound of the shared video could not be taken", error);
            return false;
        } finally {
            extractor.release();
            if (muxer != null) {
                try {
                    if (started) {
                        muxer.stop();
                    }
                } catch (RuntimeException error) {
                    Logger.error(getLogTag(), "The sound file of the shared video could not be finished", error);
                } finally {
                    muxer.release();
                }
            }
        }
    }

    // "Song.mp4" becomes "Song.m4a"; a name with no extension gets one.
    private static String soundName(String name) {
        int dot = name.lastIndexOf('.');
        return (dot > 0 ? name.substring(0, dot) : name) + ".m4a";
    }

    // The file name the sharing app gives, or a plain one.
    private String displayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) {
                return cursor.getString(0);
            }
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The shared file name could not be read", error);
        }
        String last = uri.getLastPathSegment();
        return last == null || last.isEmpty() ? "shared-audio" : last;
    }

    // Tells the web app a share waits, once it listens.
    private void announceShare() {
        if (shareHandlerReady && (sharedText.get() != null || sharedFile.get() != null)) {
            bridge.triggerWindowJSEvent("vocaldrill:share");
        }
    }

    @PluginMethod
    public void setBackHandlerReady(PluginCall call) {
        Boolean ready = call.getBoolean("ready");
        if (ready == null) {
            call.reject("setBackHandlerReady requires a boolean 'ready' option");
            return;
        }
        backHandlerReady = ready;
        call.resolve();
    }

    @PluginMethod
    public void moveToBackground(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on == null) {
            call.reject("setKeepScreenOn requires a boolean 'on' option");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (on) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    // setShareHandlerReady and takeSharedText need no try: they call no Android API that throws. The event is only
    // posted to the main thread, and JSObject.put(String, String) handles its own JSONException.
    @PluginMethod
    public void setShareHandlerReady(PluginCall call) {
        Boolean ready = call.getBoolean("ready");
        if (ready == null) {
            call.reject("setShareHandlerReady requires a boolean 'ready' option");
            return;
        }
        shareHandlerReady = ready;
        announceShare();
        call.resolve();
    }

    @PluginMethod
    public void takeSharedText(PluginCall call) {
        JSObject result = new JSObject();
        String text = sharedText.getAndSet(null);
        if (text != null) {
            result.put("text", text);
        }
        call.resolve(result);
    }

    /** The one shared file the plugin keeps ({path, name, type} or {name, type, tooLarge}), forgotten as it is handed over. */
    @PluginMethod
    public void takeSharedFile(PluginCall call) {
        JSObject file = sharedFile.getAndSet(null);
        JSObject result = new JSObject();
        if (file != null) {
            result.put("file", file);
        }
        call.resolve(result);
    }

    // Only the clip description: Android shows no paste notice for it. Android 10 and later answer only while the app
    // has the window focus, and no text then.
    @PluginMethod
    public void hasClipboardText(PluginCall call) {
        boolean value = false;
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipDescription description = clipboard == null ? null : clipboard.getPrimaryClipDescription();
            value = description != null && description.hasMimeType("text/*");
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The clipboard could not be checked", error);
        }
        JSObject result = new JSObject();
        result.put("value", value);
        call.resolve(result);
    }

    // The first clip item as text; Android may show its paste notice.
    @PluginMethod
    public void readClipboardText(PluginCall call) {
        JSObject result = new JSObject();
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard == null ? null : clipboard.getPrimaryClip();
            CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(getContext());
            if (text != null) {
                result.put("text", text.toString());
            }
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The clipboard could not be read", error);
        }
        call.resolve(result);
    }
}
