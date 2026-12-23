# 亿卡通 Android 壳工程
# WebView + JS 桥，无需混淆排除第三方反射类；如后续接入 ML Kit/llama.cpp，再补 keep 规则。
-keepattributes *Annotation*
-keep class com.yikatong.app.Bridge { public *; }
