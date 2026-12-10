package com.projectivybridge.labprobe;

import android.content.Context;
import android.os.Environment;
import android.os.SystemClock;
import org.json.JSONObject;
import java.io.File;
import java.io.FileWriter;
import java.io.IOException;

final class ProbeLog {
    private ProbeLog() {}
    static File sessionDir(Context c) {
        File base = c.getExternalFilesDir(null);
        File dir = new File(base == null ? c.getFilesDir() : base, "sessions");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }
    static void setCurrentSession(Context c, String session) { c.getSharedPreferences("probe", Context.MODE_PRIVATE).edit().putString("session", session == null ? "standalone" : session).apply(); }
    static String currentSession(Context c) { return c.getSharedPreferences("probe", Context.MODE_PRIVATE).getString("session", "standalone"); }
    static synchronized void write(Context c, String session, String type, JSONObject data) {
        try {
            JSONObject row = new JSONObject();
            row.put("wall_time_ms", System.currentTimeMillis());
            row.put("elapsed_realtime_ms", SystemClock.elapsedRealtime());
            row.put("uptime_ms", SystemClock.uptimeMillis());
            row.put("session_id", session == null ? "standalone" : session);
            row.put("source", "android_probe");
            row.put("type", type);
            row.put("data", data == null ? new JSONObject() : data);
            File f = new File(sessionDir(c), (session == null ? "standalone" : session) + ".jsonl");
            try (FileWriter w = new FileWriter(f, true)) { w.write(row.toString()); w.write("\n"); }
        } catch (Exception ignored) { }
    }
    static JSONObject obj(String key, Object value) {
        JSONObject o = new JSONObject();
        try { o.put(key, value); } catch (Exception ignored) { }
        return o;
    }
}
