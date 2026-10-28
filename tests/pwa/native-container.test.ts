import { access, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const ANDROID_MANIFEST = new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url);
const BRIDGE_CHROME_CLIENT = new URL(
  '../../node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/BridgeWebChromeClient.java',
  import.meta.url
);

// Attributes of each <uses-permission> element; declarations inside XML comments do not count.
function permissionDeclarations(manifest: string): Map<string, string>[] {
  const uncommented = manifest.replace(/<!--[\s\S]*?-->/g, '');
  return Array.from(uncommented.matchAll(/<uses-permission(?:-sdk-23)?\s([^>]*)>/g), (element) => {
    const attributes = element[1].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g);
    return new Map(Array.from(attributes, (match) => [match[1], match[2] ?? match[3]] as const));
  });
}

// Every permission named by a declaration, including restricted ones, so the allowlist sees them all.
function declaredPermissions(manifest: string): Set<string> {
  const names = permissionDeclarations(manifest).map((attributes) => attributes.get('android:name'));
  return new Set(names.filter((name): name is string => name !== undefined));
}

// A declaration capped by maxSdkVersion or removed by the manifest merger does not grant on current devices.
function isRestricted(attributes: Map<string, string>): boolean {
  const mergerNode = attributes.get('tools:node');
  return attributes.has('android:maxSdkVersion') || mergerNode === 'remove' || mergerNode === 'removeAll';
}

// Permissions declared without any restricting attribute on any of their declarations.
function grantablePermissions(manifest: string): Set<string> {
  const restricted = permissionDeclarations(manifest).filter(isRestricted);
  const restrictedNames = new Set(restricted.map((attributes) => attributes.get('android:name')));
  return new Set([...declaredPermissions(manifest)].filter((name) => !restrictedNames.has(name)));
}

function methodBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) {
    throw new Error(`Bridge source no longer contains ${signature}`);
  }
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') {
      depth += 1;
    } else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open + 1, index);
      }
    }
  }
  throw new Error(`Unterminated body for ${signature}`);
}

// Android permissions the bridge requests before granting a WebView capture resource.
function bridgeCapturePermissions(source: string, resource: 'AUDIO_CAPTURE' | 'VIDEO_CAPTURE'): string[] {
  const body = methodBody(source, 'public void onPermissionRequest(');
  const marker = `contains("android.webkit.resource.${resource}")`;
  const markerIndex = body.indexOf(marker);
  if (markerIndex < 0) {
    throw new Error(`onPermissionRequest no longer checks ${resource}`);
  }
  const block = methodBody(body.slice(markerIndex), marker);
  return Array.from(
    block.matchAll(/Manifest\.permission\.([A-Z0-9_]+)|"android\.permission\.([A-Z0-9_]+)"/g),
    (match) => `android.permission.${match[1] ?? match[2]}`
  );
}

describe('native Capacitor delivery', () => {
  it('configures the same dist bundle for iOS and Android synchronization', async () => {
    const [config, packageJson] = await Promise.all([
      readFile(new URL('../../capacitor.config.json', import.meta.url), 'utf8'),
      readFile(new URL('../../package.json', import.meta.url), 'utf8')
    ]);
    const scripts = JSON.parse(packageJson).scripts as Record<string, string>;

    expect(config).toContain('"webDir": "dist"');
    expect(config).toContain('"appId": "com.vocalpractice.helper"');
    expect(config).toContain('"appName": "Vocal Drill"');
    expect(scripts['build:ios']).toContain('npm run build');
    expect(scripts['build:ios']).toContain('cap sync ios');
    expect(scripts['build:android']).toContain('npm run build');
    expect(scripts['build:android']).toContain('cap sync android');
  });

  it('declares only camera and microphone capabilities needed by the local recorder', async () => {
    const [iosPlist, androidManifest, bridgeSource] = await Promise.all([
      readFile(new URL('../../ios/App/App/Info.plist', import.meta.url), 'utf8'),
      readFile(ANDROID_MANIFEST, 'utf8'),
      readFile(BRIDGE_CHROME_CLIENT, 'utf8')
    ]);
    const expected = new Set([
      ...bridgeCapturePermissions(bridgeSource, 'AUDIO_CAPTURE'),
      ...bridgeCapturePermissions(bridgeSource, 'VIDEO_CAPTURE'),
      'android.permission.INTERNET'
    ]);

    expect(iosPlist).toContain('NSMicrophoneUsageDescription');
    expect(iosPlist).toContain('NSCameraUsageDescription');
    expect([...declaredPermissions(androidManifest)].sort()).toEqual([...expected].sort());
  });

  it('declares every permission the bundled Capacitor bridge requests for WebView audio and video capture', async () => {
    const [androidManifest, bridgeSource] = await Promise.all([
      readFile(ANDROID_MANIFEST, 'utf8'),
      readFile(BRIDGE_CHROME_CLIENT, 'utf8')
    ]);
    const audio = bridgeCapturePermissions(bridgeSource, 'AUDIO_CAPTURE');
    const video = bridgeCapturePermissions(bridgeSource, 'VIDEO_CAPTURE');
    const declared = grantablePermissions(androidManifest);

    expect(audio).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(audio).toContain('android.permission.RECORD_AUDIO');
    expect(video).toContain('android.permission.CAMERA');
    for (const permission of [...audio, ...video]) {
      expect(declared, permission).toContain(permission);
    }
  });

  it('does not count a permission declaration that only appears inside an XML comment', () => {
    const fixture = [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '    <!-- <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" /> -->',
      '    <!--',
      '    <uses-permission android:name="android.permission.CAMERA" />',
      '    -->',
      '    <uses-permission android:name="android.permission.RECORD_AUDIO" />',
      '</manifest>'
    ].join('\n');

    expect([...declaredPermissions(fixture)]).toEqual(['android.permission.RECORD_AUDIO']);
  });

  it('reads permission names written with single quotes or spaces around the equals sign', () => {
    const fixture = [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      "    <uses-permission android:name='android.permission.READ_EXTERNAL_STORAGE' />",
      '    <uses-permission android:name = "android.permission.READ_MEDIA_AUDIO" />',
      '</manifest>'
    ].join('\n');

    expect([...declaredPermissions(fixture)].sort()).toEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_AUDIO'
    ]);
  });

  it('does not treat a declaration capped by maxSdkVersion or removed by the merger as grantable', () => {
    const fixture = [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"',
      '    xmlns:tools="http://schemas.android.com/tools">',
      '    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" android:maxSdkVersion="22" />',
      '    <uses-permission android:name="android.permission.CAMERA" tools:node="remove" />',
      '    <uses-permission android:name="android.permission.RECORD_AUDIO" />',
      '</manifest>'
    ].join('\n');

    expect([...declaredPermissions(fixture)].sort()).toEqual([
      'android.permission.CAMERA',
      'android.permission.MODIFY_AUDIO_SETTINGS',
      'android.permission.RECORD_AUDIO'
    ]);
    expect([...grantablePermissions(fixture)]).toEqual(['android.permission.RECORD_AUDIO']);
  });

  it('reads bridge capture permissions written as Manifest constants or string literals', () => {
    const source = [
      'public void onPermissionRequest(final PermissionRequest request) {',
      '    if (Arrays.asList(request.getResources()).contains("android.webkit.resource.AUDIO_CAPTURE")) {',
      '        permissionList.add("android.permission.MODIFY_AUDIO_SETTINGS");',
      '        permissionList.add(Manifest.permission.RECORD_AUDIO);',
      '    }',
      '}'
    ].join('\n');

    expect(bridgeCapturePermissions(source, 'AUDIO_CAPTURE')).toEqual([
      'android.permission.MODIFY_AUDIO_SETTINGS',
      'android.permission.RECORD_AUDIO'
    ]);
  });

  it('uses the CocoaPods iOS project form so the simulator build has a resolved workspace', async () => {
    await expect(access(new URL('../../ios/App/Podfile', import.meta.url))).resolves.toBeUndefined();
    await expect(access(new URL('../../ios/App/App.xcworkspace', import.meta.url))).resolves.toBeUndefined();
  });

  it('keeps the Android instrumentation smoke source aligned with the configured application ID', async () => {
    const canonicalTest = new URL(
      '../../android/app/src/androidTest/java/com/vocalpractice/helper/ExampleInstrumentedTest.java',
      import.meta.url
    );
    const stalePlaceholder = new URL(
      '../../android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java',
      import.meta.url
    );

    await expect(access(canonicalTest)).resolves.toBeUndefined();
    const source = await readFile(canonicalTest, 'utf8');

    expect(source).toMatch(/^package com\.vocalpractice\.helper;/m);
    expect(source).toMatch(/assertEquals\(\s*"com\.vocalpractice\.helper"\s*,\s*appContext\.getPackageName\(\)\s*\)/);
    await expect(access(stalePlaceholder)).rejects.toMatchObject({ code: 'ENOENT' });
    // Source alignment is not evidence that instrumentation ran on a physical device or emulator.
  });

  it('ships localized iOS microphone and camera purpose text for every supported app language', async () => {
    const resourcePaths = ['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant', 'es'].map(
      (language) => new URL(`../../ios/App/App/${language}.lproj/InfoPlist.strings`, import.meta.url)
    );
    const [project, ...resources] = await Promise.all([
      readFile(new URL('../../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8'),
      ...resourcePaths.map((path) => readFile(path, 'utf8'))
    ]);

    expect(project).toContain('InfoPlist.strings');
    for (const resource of resources) {
      expect(resource).toContain('NSMicrophoneUsageDescription');
      expect(resource).toContain('NSCameraUsageDescription');
    }
  });

  it('uses the canonical product name across native launch and app surfaces', async () => {
    const [launchScreen, bridgeViewController, iosPlist, androidStrings, appUi] = await Promise.all([
      readFile(new URL('../../ios/App/App/Base.lproj/LaunchScreen.storyboard', import.meta.url), 'utf8'),
      readFile(new URL('../../ios/App/App/VocalBridgeViewController.swift', import.meta.url), 'utf8'),
      readFile(new URL('../../ios/App/App/Info.plist', import.meta.url), 'utf8'),
      readFile(new URL('../../android/app/src/main/res/values/strings.xml', import.meta.url), 'utf8'),
      readFile(new URL('../../src/ui/app.ts', import.meta.url), 'utf8')
    ]);

    expect(launchScreen).toContain('Vocal Drill');
    expect(launchScreen).toContain('연습을 준비하고 있어요.');
    expect(iosPlist).toContain('<string>Vocal Drill</string>');
    expect(androidStrings).toContain('<string name="app_name">Vocal Drill</string>');
    expect(androidStrings).toContain('<string name="title_activity_main">Vocal Drill</string>');
    expect(appUi).toContain('<span class="wordmark">Vocal Drill</span>');
    expect(launchScreen).not.toContain('image="Splash"');
    expect(bridgeViewController).toContain('backgroundColor');
    expect(bridgeViewController).toContain('isOpaque = false');
  });
});
