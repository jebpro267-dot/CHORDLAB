# ChordLab Android ProGuard / R8 rules

# Preserve Capacitor bridge annotations and plugin methods invoked via reflection
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
}
-keepattributes *Annotation*,Signature,SourceFile,LineNumberTable
-keepclassmembers class app.chordlab.mobile.MainActivity {
    public *;
}
-dontwarn org.apache.cordova.**
