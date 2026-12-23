package com.kdmv.kdmvcut

import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        VideoEngine(applicationContext, flutterEngine.dartExecutor.binaryMessenger, flutterEngine.renderer)
    }
}
