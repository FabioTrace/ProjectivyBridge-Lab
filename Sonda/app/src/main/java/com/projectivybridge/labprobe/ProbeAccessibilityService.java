package com.projectivybridge.labprobe;

import android.accessibilityservice.AccessibilityService;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import org.json.JSONObject;

public class ProbeAccessibilityService extends AccessibilityService {
    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e == null) return;
        try {
            JSONObject d = new JSONObject();
            d.put("event_type", e.getEventType()); d.put("package", String.valueOf(e.getPackageName()));
            d.put("class", String.valueOf(e.getClassName())); d.put("window_id", e.getWindowId());
            d.put("event_time_uptime_ms", e.getEventTime());
            d.put("system_uptime_ms", SystemClock.uptimeMillis());
            ProbeLog.write(this, ProbeLog.currentSession(this), "accessibility_event", d);
        } catch (Exception ignored) { }
    }
    @Override public void onInterrupt() { ProbeLog.write(this, ProbeLog.currentSession(this), "accessibility_interrupted", new JSONObject()); }
}
