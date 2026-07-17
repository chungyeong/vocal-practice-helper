import { access, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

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
    const [iosPlist, androidManifest] = await Promise.all([
      readFile(new URL('../../ios/App/App/Info.plist', import.meta.url), 'utf8'),
      readFile(new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
    ]);

    expect(iosPlist).toContain('NSMicrophoneUsageDescription');
    expect(iosPlist).toContain('NSCameraUsageDescription');
    expect(androidManifest).toContain('android.permission.RECORD_AUDIO');
    expect(androidManifest).toContain('android.permission.CAMERA');
    expect(androidManifest).not.toContain('android.permission.READ_MEDIA_AUDIO');
    expect(androidManifest).not.toContain('android.permission.READ_EXTERNAL_STORAGE');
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
