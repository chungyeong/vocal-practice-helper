#!/usr/bin/env bash
#
# Local release gate for the Android Play upload build (specs/delivery-automation.md,
# "Android release build (Play upload)"). Every case uses a throwaway keystore created in a
# temporary directory; the owner's upload key and properties file are never read or written.

set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
readonly REPO_ROOT
readonly ANDROID_DIR="$REPO_ROOT/android"
readonly OUTPUTS_DIR="$ANDROID_DIR/app/build/outputs"
readonly BUNDLE="$OUTPUTS_DIR/bundle/release/app-release.aab"
readonly RELEASE_APKS="$OUTPUTS_DIR/apk/release"
readonly THROWAWAY_CN='Vocal Drill Release Gate Throwaway'
# The merged release manifest permissions the pinned SDK versions produce (Native app ads 8).
readonly PINNED_PERMISSIONS="$ANDROID_DIR/merged-permissions.txt"
# Placeholder AdMob IDs outside Google's test publisher; no case reads the committed AdMob config.
readonly PLACEHOLDER_APP_ID='ca-app-pub-0000000000000000~0000000000'
readonly GOOGLE_TEST_APP_ID='ca-app-pub-3940256099942544~3347511713'
# Google's sample app ID for iOS: another ID of the test publisher.
readonly GOOGLE_SAMPLE_APP_ID='ca-app-pub-3940256099942544~1458002511'
# The ad mode the web build wrote into the synced bundle; each case sets it and the run restores it.
readonly AD_MODE_MARKER="$ANDROID_DIR/app/src/main/assets/public/admob-mode.txt"

fail() {
  echo "android release verification failed: $*" >&2
  exit 1
}

[ -n "${JAVA_HOME:-}" ] || fail 'JAVA_HOME must point at a JDK 21 home'
[ -n "${ANDROID_HOME:-}" ] || fail 'ANDROID_HOME must point at the Android SDK'
[ -x "$JAVA_HOME/bin/keytool" ] || fail "no keytool in JAVA_HOME ($JAVA_HOME/bin/keytool)"
[ -x "$JAVA_HOME/bin/jarsigner" ] || fail "no jarsigner in JAVA_HOME ($JAVA_HOME/bin/jarsigner)"
BUILD_TOOLS=$(ls "$ANDROID_HOME/build-tools" 2>/dev/null | sort -V | tail -n 1) || BUILD_TOOLS=''
readonly APKSIGNER="$ANDROID_HOME/build-tools/$BUILD_TOOLS/apksigner"
readonly AAPT2="$ANDROID_HOME/build-tools/$BUILD_TOOLS/aapt2"
[ -n "$BUILD_TOOLS" ] && [ -x "$APKSIGNER" ] || fail "no apksigner in $ANDROID_HOME/build-tools"
[ -x "$AAPT2" ] || fail "no aapt2 in $ANDROID_HOME/build-tools/$BUILD_TOOLS"
[ -f "$PINNED_PERMISSIONS" ] || fail "no pinned permission list at $PINNED_PERMISSIONS"

# A release output already on disk may be the owner's real upload bundle; never overwrite or delete it.
for existing in "$OUTPUTS_DIR/bundle/release" "$RELEASE_APKS"; do
  [ ! -e "$existing" ] || fail "$existing already exists; move it aside before running the release gate"
done

# Only the locations this script sets may select a properties or AdMob config file. JVM options or
# a gradle.properties file naming the property would win over the environment and could point at
# the owner's file.
unset ORG_GRADLE_PROJECT_vocalDrillKeystoreProperties ORG_GRADLE_PROJECT_vocalDrillAdmobConfig
for options in GRADLE_OPTS JAVA_OPTS JAVA_TOOL_OPTIONS; do
  for property in vocalDrillKeystoreProperties vocalDrillAdmobConfig; do
    case "${!options:-}" in
      *"$property"*) fail "$options mentions $property; unset it so the gate controls which file is read" ;;
    esac
  done
done
while IFS= read -r properties; do
  for property in vocalDrillKeystoreProperties vocalDrillAdmobConfig; do
    if grep -q "$property" "$properties"; then
      fail "$properties sets $property; remove it so the gate controls which file is read"
    fi
  done
done < <({ [ ! -f "${GRADLE_USER_HOME:-$HOME/.gradle}/gradle.properties" ] \
  || echo "${GRADLE_USER_HOME:-$HOME/.gradle}/gradle.properties"; find "$ANDROID_DIR" -name gradle.properties -type f; })

if [ ! -d "$ANDROID_DIR/capacitor-cordova-android-plugins" ] || [ ! -d "$ANDROID_DIR/app/src/main/assets/public" ]; then
  (cd "$REPO_ROOT" && npm run build:android)
fi

# Debug APKs and release SDK dependency metadata are rebuilt by some cases; remove them afterwards
# unless they were already there.
debug_apk_existed=false
[ ! -e "$OUTPUTS_DIR/apk/debug" ] || debug_apk_existed=true
sdk_dependencies_existed=false
[ ! -e "$OUTPUTS_DIR/sdk-dependencies/release" ] || sdk_dependencies_existed=true

WORK_DIR=$(mktemp -d)
readonly WORK_DIR
# Logs of failing cases outlive the run; the directory is removed on exit when it stays empty.
LOG_DIR=$(mktemp -d "${TMPDIR:-/tmp}/vocal-drill-release-gate-logs.XXXXXX")
readonly LOG_DIR

[ ! -f "$AD_MODE_MARKER" ] || cp "$AD_MODE_MARKER" "$WORK_DIR/original-ad-mode"

# Puts back the ad mode marker the synced bundle had before the run, or removes the gate's own.
restore_ad_mode_marker() {
  if [ -f "$WORK_DIR/original-ad-mode" ]; then
    cp "$WORK_DIR/original-ad-mode" "$AD_MODE_MARKER"
  else
    rm -f "$AD_MODE_MARKER"
  fi
}

cleanup() {
  restore_ad_mode_marker
  rm -rf "$WORK_DIR" "$OUTPUTS_DIR/bundle/release" "$RELEASE_APKS"
  rmdir "$LOG_DIR" 2>/dev/null || true
  if [ "$debug_apk_existed" = false ]; then
    rm -rf "$OUTPUTS_DIR/apk/debug"
  fi
  if [ "$sdk_dependencies_existed" = false ]; then
    rm -rf "$OUTPUTS_DIR/sdk-dependencies/release"
  fi
}
trap cleanup EXIT

# 24 hex characters; od reads a fixed byte count, so no pipe is cut short under pipefail.
random_secret() {
  od -An -N12 -tx1 /dev/urandom | tr -d ' \n'
}

STORE_PASSWORD=$(random_secret)
MARKER=$(random_secret)
readonly STORE_PASSWORD MARKER
readonly ABSENT="$WORK_DIR/absent/keystore.properties"
readonly VALID="$WORK_DIR/valid/keystore.properties"
readonly INCOMPLETE="$WORK_DIR/incomplete/keystore.properties"
readonly UNREADABLE="$WORK_DIR/unreadable/keystore.properties"
readonly ADMOB="$WORK_DIR/admob/placeholder.json"
readonly ADMOB_EMPTY_APP_ID="$WORK_DIR/admob/empty-app-id.json"
readonly ADMOB_TEST_APP_ID="$WORK_DIR/admob/test-app-id.json"
readonly ADMOB_SAMPLE_APP_ID="$WORK_DIR/admob/sample-app-id.json"
readonly ADMOB_UNIT_AS_APP_ID="$WORK_DIR/admob/unit-as-app-id.json"
readonly ADMOB_SPACED_APP_ID="$WORK_DIR/admob/spaced-app-id.json"
mkdir -p "$WORK_DIR/valid" "$WORK_DIR/incomplete" "$WORK_DIR/unreadable" "$WORK_DIR/admob"

# admob_config <file> <androidAppId>: placeholder ad unit IDs, so only androidAppId differs per case.
admob_config() {
  printf '{\n  "androidAppId": "%s",\n  "bannerAdUnitId": "ca-app-pub-0000000000000000/0000000001",\n  "appOpenAdUnitId": "ca-app-pub-0000000000000000/0000000002"\n}\n' \
    "$2" >"$1"
}
admob_config "$ADMOB" "$PLACEHOLDER_APP_ID"
admob_config "$ADMOB_EMPTY_APP_ID" ''
admob_config "$ADMOB_TEST_APP_ID" "$GOOGLE_TEST_APP_ID"
admob_config "$ADMOB_SAMPLE_APP_ID" "$GOOGLE_SAMPLE_APP_ID"
admob_config "$ADMOB_UNIT_AS_APP_ID" 'ca-app-pub-0000000000000000/0000000001'
admob_config "$ADMOB_SPACED_APP_ID" " $PLACEHOLDER_APP_ID"

"$JAVA_HOME/bin/keytool" -genkeypair -keystore "$WORK_DIR/valid/throwaway.jks" -storetype PKCS12 \
  -alias upload -keyalg RSA -keysize 2048 -validity 2 -dname "CN=$THROWAWAY_CN" \
  -storepass "$STORE_PASSWORD" -keypass "$STORE_PASSWORD" >/dev/null 2>&1 \
  || fail 'could not create the throwaway keystore'
# storeFile is relative on purpose: it must resolve against the properties file's directory.
printf 'storeFile=throwaway.jks\nstorePassword=%s\nkeyAlias=upload\nkeyPassword=%s\n' \
  "$STORE_PASSWORD" "$STORE_PASSWORD" >"$VALID"
printf 'storeFile=throwaway.jks\nstorePassword=%s\nkeyPassword=\n' "$MARKER" >"$INCOMPLETE"
# Any attempt to open this file fails, so a build that succeeds with it never read it.
cp "$VALID" "$UNREADABLE"
chmod 000 "$UNREADABLE"

# The owner's default path is only used when neither the Gradle property nor this variable is
# set. Every case below names its own path; this export also covers anything they do not name.
export VOCAL_DRILL_KEYSTORE_PROPERTIES="$ABSENT"

failures=0

# report <PASS|FAIL> <case> <detail>: a failing case keeps its Gradle log in LOG_DIR.
report() {
  local status=$1
  local name=$2
  local detail=$3
  echo "$status ($name) $detail"
  if [ "$status" = FAIL ]; then
    failures=$((failures + 1))
    [ ! -f "$WORK_DIR/$name.log" ] || cp "$WORK_DIR/$name.log" "$LOG_DIR/"
  fi
}

# run_gradle <log> <args...>: runs Gradle without a daemon so no case inherits another's state, on a
# synced bundle whose ad mode marker says AD_MODE (test, android-release, or none for no marker).
run_gradle() {
  local log=$1
  shift
  case "${AD_MODE:-}" in
    test | android-release) printf '%s' "$AD_MODE" >"$AD_MODE_MARKER" ;;
    none) rm -f "$AD_MODE_MARKER" ;;
    *) fail "a case names no ad mode (AD_MODE=${AD_MODE:-})" ;;
  esac
  local status=0
  (cd "$ANDROID_DIR" && ./gradlew --no-daemon --console=plain "$@") >"$log" 2>&1 || status=$?
  return "$status"
}

leaks_secret() {
  grep -q -e "$STORE_PASSWORD" -e "$MARKER" "$1"
}

gradle_error() {
  grep -A3 'What went wrong' "$1" | tail -n 3 | tr '\n' ' '
}

release_artifact_exists() {
  [ -e "$BUNDLE" ] || [ -e "$RELEASE_APKS" ]
}

# Every case starts without release outputs, so one case's artifact never counts against another.
# Release outputs present before the run were refused above, so these are always the gate's own.
clear_release_outputs() {
  rm -rf "$OUTPUTS_DIR/bundle/release" "$RELEASE_APKS"
}

# expect_failure <case> <description> <needle...> -- <gradle args...>
expect_failure() {
  local name=$1
  local description=$2
  shift 2
  local needles=()
  while [ "$1" != -- ]; do
    needles+=("$1")
    shift
  done
  shift
  clear_release_outputs
  local log="$WORK_DIR/$name.log"
  if run_gradle "$log" "$@"; then
    report FAIL "$name" "$description: Gradle succeeded"
    return
  fi
  if leaks_secret "$log"; then
    report FAIL "$name" "$description: the output contains a password from the properties file"
    return
  fi
  for needle in "${needles[@]}"; do
    if ! grep -qF -- "$needle" "$log"; then
      report FAIL "$name" "$description: the output does not name '$needle'"
      return
    fi
  done
  if release_artifact_exists; then
    report FAIL "$name" "$description: a release artifact was produced"
    return
  fi
  report PASS "$name" "$description: failed naming ${needles[*]}, no release artifact"
}

# expect_success <case> <description> <gradle args...>: no release artifact may appear.
expect_success() {
  local name=$1
  local description=$2
  shift 2
  clear_release_outputs
  local log="$WORK_DIR/$name.log"
  if ! run_gradle "$log" "$@"; then
    report FAIL "$name" "$description: Gradle failed: $(gradle_error "$log")"
  elif leaks_secret "$log"; then
    report FAIL "$name" "$description: the output contains a password"
  elif release_artifact_exists; then
    report FAIL "$name" "$description: a release artifact was produced"
  else
    report PASS "$name" "$description: succeeded, no release artifact"
  fi
}

# expect_signed_bundle <case> <description> <gradle args...>
expect_signed_bundle() {
  local name=$1
  local description=$2
  shift 2
  clear_release_outputs
  local log="$WORK_DIR/$name.log"
  if ! run_gradle "$log" "$@"; then
    if leaks_secret "$log"; then
      report FAIL "$name" "$description: Gradle failed and its output contains a password"
    else
      report FAIL "$name" "$description: Gradle failed: $(gradle_error "$log")"
    fi
    return
  fi
  local certs="$WORK_DIR/$name.certs"
  if ! "$JAVA_HOME/bin/jarsigner" -verify -certs -verbose "$BUNDLE" >"$certs" 2>&1; then
    report FAIL "$name" "$description: jarsigner could not verify $BUNDLE"
  elif ! grep -q 'jar verified' "$certs" || ! grep -q "CN=$THROWAWAY_CN" "$certs"; then
    report FAIL "$name" "$description: the bundle is not signed by the throwaway certificate"
  elif leaks_secret "$log"; then
    report FAIL "$name" "$description: the output contains a password"
  else
    report PASS "$name" "$description: app-release.aab verified, signer CN=$THROWAWAY_CN"
  fi
  rm -rf "$OUTPUTS_DIR/bundle/release"
}

# expect_signed_release_apks <case> <description> <gradle args...>: every release APK is signed by
# the throwaway certificate alone, and no unsigned APK is produced.
expect_signed_release_apks() {
  local name=$1
  local description=$2
  shift 2
  clear_release_outputs
  local log="$WORK_DIR/$name.log"
  if ! run_gradle "$log" "$@"; then
    report FAIL "$name" "$description: Gradle failed: $(gradle_error "$log")"
    return
  fi
  local apks=()
  while IFS= read -r apk; do
    apks+=("$apk")
  done < <(find "$RELEASE_APKS" -name '*.apk' -type f 2>/dev/null | sort)
  local problem=''
  if [ "${#apks[@]}" -eq 0 ]; then
    problem='no release APK was produced'
  elif leaks_secret "$log"; then
    problem='the output contains a password'
  fi
  local certs="$WORK_DIR/$name.certs"
  for apk in ${apks[@]+"${apks[@]}"}; do
    [ -z "$problem" ] || break
    case "$(basename "$apk")" in
      *unsigned*) problem="unsigned release APK $(basename "$apk")" ;;
    esac
    [ -z "$problem" ] || break
    if ! "$APKSIGNER" verify --print-certs "$apk" >"$certs" 2>&1; then
      problem="apksigner could not verify $(basename "$apk")"
    elif [ "$(grep -c 'certificate DN:' "$certs")" -ne "$(grep -c "certificate DN: CN=$THROWAWAY_CN" "$certs")" ] \
      || ! grep -q "certificate DN: CN=$THROWAWAY_CN" "$certs"; then
      problem="$(basename "$apk") is not signed by the throwaway certificate alone"
    fi
  done
  if [ -n "$problem" ]; then
    report FAIL "$name" "$description: $problem"
  else
    report PASS "$name" "$description: ${#apks[@]} release APK(s) verified, signer CN=$THROWAWAY_CN"
  fi
  rm -rf "$RELEASE_APKS"
}

# expect_release_manifest <case> <description> <gradle args...>: the release APK's merged manifest
# requests exactly the pinned permissions and names the config file's AdMob app ID.
expect_release_manifest() {
  local name=$1
  local description=$2
  shift 2
  clear_release_outputs
  local log="$WORK_DIR/$name.log"
  if ! run_gradle "$log" "$@"; then
    report FAIL "$name" "$description: Gradle failed: $(gradle_error "$log")"
    return
  fi
  local apk="$RELEASE_APKS/app-release.apk"
  local permissions="$WORK_DIR/$name.permissions"
  local manifest="$WORK_DIR/$name.manifest"
  if [ ! -f "$apk" ]; then
    report FAIL "$name" "$description: no app-release.apk was produced"
  elif ! "$AAPT2" dump permissions "$apk" >"$permissions.raw" 2>&1 \
    || ! "$AAPT2" dump xmltree --file AndroidManifest.xml "$apk" >"$manifest" 2>&1; then
    report FAIL "$name" "$description: aapt2 could not read $(basename "$apk")"
  elif ! grep -v '^package:' "$permissions.raw" | LC_ALL=C sort | diff -u "$PINNED_PERMISSIONS" - >"$permissions.diff"; then
    report FAIL "$name" "$description: merged permissions differ from $PINNED_PERMISSIONS: $(tr '\n' ' ' <"$permissions.diff")"
  elif ! grep -A2 'com.google.android.gms.ads.APPLICATION_ID' "$manifest" | grep -qF "\"$PLACEHOLDER_APP_ID\""; then
    report FAIL "$name" "$description: the merged manifest does not name the AdMob app ID $PLACEHOLDER_APP_ID"
  else
    report PASS "$name" "$description: $(grep -c . "$PINNED_PERMISSIONS") pinned permission lines match, APPLICATION_ID=$PLACEHOLDER_APP_ID"
  fi
  rm -rf "$RELEASE_APKS"
}

AD_MODE=android-release expect_failure a 'bundleRelease with the property naming a nonexistent file' \
  "$ABSENT" -- bundleRelease "-PvocalDrillKeystoreProperties=$ABSENT" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_failure b 'bundleRelease with keyAlias absent and keyPassword empty' \
  "$INCOMPLETE" keyAlias keyPassword -- bundleRelease "-PvocalDrillKeystoreProperties=$INCOMPLETE" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_signed_bundle c 'bundleRelease with a complete file and a relative storeFile' \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_failure d 'assembleRelease with keyAlias absent and keyPassword empty' \
  "$INCOMPLETE" keyAlias keyPassword -- assembleRelease "-PvocalDrillKeystoreProperties=$INCOMPLETE" "-PvocalDrillAdmobConfig=$ADMOB"

VOCAL_DRILL_KEYSTORE_PROPERTIES="$VALID" AD_MODE=android-release expect_failure e1 \
  'bundleRelease with the environment naming a complete file and the property a nonexistent one' \
  "$ABSENT" -- bundleRelease "-PvocalDrillKeystoreProperties=$ABSENT" "-PvocalDrillAdmobConfig=$ADMOB"

VOCAL_DRILL_KEYSTORE_PROPERTIES="$VALID" AD_MODE=android-release expect_signed_bundle e2 \
  'bundleRelease with only the environment naming a complete file' bundleRelease "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_success f 'assembleDebug with an incomplete file' \
  assembleDebug "-PvocalDrillKeystoreProperties=$INCOMPLETE" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_success f2 'assembleDebug with the property naming a nonexistent file (the CI condition)' \
  assembleDebug "-PvocalDrillKeystoreProperties=$ABSENT" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_success f3 'assembleDebug with an unreadable properties file (debug never opens it)' \
  assembleDebug "-PvocalDrillKeystoreProperties=$UNREADABLE" "-PvocalDrillAdmobConfig=$ADMOB"

VOCAL_DRILL_KEYSTORE_PROPERTIES="$VALID" AD_MODE=android-release expect_failure g \
  'abbreviated bundleR task name with a complete file available' \
  'no requested task name selects the release variant' -- bundleR "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_failure h1 'assemble with keyAlias absent and keyPassword empty' \
  "$INCOMPLETE" keyAlias keyPassword -- assemble "-PvocalDrillKeystoreProperties=$INCOMPLETE" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_failure h2 'build with keyAlias absent and keyPassword empty' \
  "$INCOMPLETE" keyAlias keyPassword -- build "-PvocalDrillKeystoreProperties=$INCOMPLETE" "-PvocalDrillAdmobConfig=$ADMOB"

# assemble builds both variants from one synced bundle, which cannot carry both ad modes.
AD_MODE=test expect_failure h3 'assemble with a complete file and a bundle in the test ad mode' \
  "has the ad mode 'test'" 'android-release' -- \
  assemble "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_signed_release_apks h4 'assembleRelease with a complete file' \
  assembleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

VOCAL_DRILL_KEYSTORE_PROPERTIES="$ABSENT" AD_MODE=test expect_success i \
  'test (debug and release unit tests) with no properties file' test "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_failure j1 'bundleRelease with a complete file and an empty androidAppId' \
  "$ADMOB_EMPTY_APP_ID" 'androidAppId is empty' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB_EMPTY_APP_ID"

AD_MODE=android-release expect_failure j2 'assembleRelease with a complete file and the Google test androidAppId' \
  "$ADMOB_TEST_APP_ID" 'androidAppId is a Google test ID' -- \
  assembleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB_TEST_APP_ID"

AD_MODE=android-release expect_failure j3 'bundleRelease with a complete file and another Google sample androidAppId' \
  "$ADMOB_SAMPLE_APP_ID" 'androidAppId is a Google test ID' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB_SAMPLE_APP_ID"

AD_MODE=android-release expect_failure j4 'bundleRelease with a complete file and an ad unit ID as androidAppId' \
  "$ADMOB_UNIT_AS_APP_ID" 'androidAppId does not match the AdMob app ID format' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB_UNIT_AS_APP_ID"

AD_MODE=android-release expect_failure j5 'bundleRelease with a complete file and whitespace around androidAppId' \
  "$ADMOB_SPACED_APP_ID" 'androidAppId has surrounding whitespace' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB_SPACED_APP_ID"

AD_MODE=android-release expect_release_manifest k 'assembleRelease with a complete file and placeholder AdMob IDs' \
  assembleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=test expect_failure m1 'bundleRelease with a complete file and a bundle in the test ad mode' \
  "has the ad mode 'test'" 'android-release' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=none expect_failure m2 'bundleRelease with a complete file and a bundle without an ad mode marker' \
  'has no ad mode marker' 'android-release' -- \
  bundleRelease "-PvocalDrillKeystoreProperties=$VALID" "-PvocalDrillAdmobConfig=$ADMOB"

AD_MODE=android-release expect_failure m3 'assembleDebug with a bundle in the android-release ad mode' \
  'Debug task' 'android-release' -- \
  assembleDebug "-PvocalDrillKeystoreProperties=$ABSENT" "-PvocalDrillAdmobConfig=$ADMOB"

if [ "$failures" -ne 0 ]; then
  fail "$failures case(s) failed; their Gradle logs are in $LOG_DIR"
fi
echo 'android release verification passed'
