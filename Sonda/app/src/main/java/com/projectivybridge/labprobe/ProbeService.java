package com.projectivybridge.labprobe;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Debug;
import android.os.Process;
import android.os.SystemClock;
import java.io.File;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class ProbeService extends Service {
    public static final String ACTION_START = "com.projectivybridge.labprobe.START";
    public static final String ACTION_STOP = "com.projectivybridge.labprobe.STOP";
    public static final String EXTRA_SESSION = "session_id";
    private static final String CHANNEL = "bridge_lab_probe";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String session = "standalone";
    private long lastUsageQuery = 0;
    private final Runnable sampler = new Runnable() {
        @Override public void run() {
            sample();
            handler.postDelayed(this, 2000);
        }
    };

    @Override public void onCreate() { super.onCreate(); session = ProbeLog.currentSession(this); createChannel(); }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            queryUsageEvents();
            sample();
            ProbeLog.write(this, session, "service_stopped", ProbeLog.obj("reason", "requested"));
            handler.removeCallbacks(sampler); stopForeground(true); stopSelf(); return START_NOT_STICKY;
        }
        if (intent != null && intent.hasExtra(EXTRA_SESSION)) {
            String requested = intent.getStringExtra(EXTRA_SESSION);
            if (requested != null && requested.matches("[A-Za-z0-9_-]{1,64}")) session = requested;
        }
        ProbeLog.setCurrentSession(this, session);
        startForeground(41, buildNotification());
        ProbeLog.write(this, session, "service_started", ProbeLog.obj("api", Build.VERSION.SDK_INT));
        handler.removeCallbacks(sampler); handler.post(sampler);
        return START_STICKY;
    }
    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Bridge Lab Probe", NotificationManager.IMPORTANCE_LOW);
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(ch);
        }
    }
    private Notification buildNotification() {
        Intent i = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, i, Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.ic_menu_info_details).setContentTitle("Bridge Lab Probe ativa").setContentText("Coleta local passiva — sessão " + session).setContentIntent(pi).setOngoing(true).build();
    }
    private void sample() {
        try {
            JSONObject d = new JSONObject();
            ActivityManager am = (ActivityManager)getSystemService(ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
            d.put("avail_mem_bytes", mi.availMem); d.put("total_mem_bytes", mi.totalMem); d.put("low_memory", mi.lowMemory); d.put("threshold_bytes", mi.threshold);
            d.put("probe_pid", Process.myPid()); d.put("probe_pss_kb", Debug.getPss());
            d.put("device_uptime_ms", SystemClock.uptimeMillis()); d.put("elapsed_realtime_ms", SystemClock.elapsedRealtime());
            d.put("api", Build.VERSION.SDK_INT);
            d.put("model", Build.MODEL); d.put("manufacturer", Build.MANUFACTURER); d.put("release", Build.VERSION.RELEASE);
            JSONArray procs = new JSONArray();
            List<ActivityManager.RunningAppProcessInfo> running = am.getRunningAppProcesses();
            if (running != null) {
                for (ActivityManager.RunningAppProcessInfo p : running) {
                    if (p.processName != null && (p.processName.contains("projectivy") || p.processName.contains("projengmenu") || p.processName.contains("amazon.tv.launcher") || p.processName.contains("firehomestarter"))) {
                        JSONObject po = new JSONObject();
                        po.put("process", p.processName);
                        po.put("importance", p.importance);
                        po.put("lru", p.lru);
                        procs.put(po);
                    }
                }
            }
            if (procs.length() > 0) d.put("watched_processes", procs);
            ProbeLog.write(this, session, "memory_sample", d);
            queryUsageEvents();
        } catch (Exception e) { ProbeLog.write(this, session, "sample_error", ProbeLog.obj("error", e.toString())); }
    }
    private void queryUsageEvents() {
        try {
            UsageStatsManager usm = (UsageStatsManager)getSystemService(Context.USAGE_STATS_SERVICE);
            long now = System.currentTimeMillis(); long from = lastUsageQuery == 0 ? now - 5000 : lastUsageQuery;
            UsageEvents events = usm.queryEvents(from, now);
            UsageEvents.Event e = new UsageEvents.Event();
            while (events != null && events.hasNextEvent()) {
                events.getNextEvent(e);
                JSONObject d = new JSONObject();
                d.put("package", e.getPackageName()); d.put("class", e.getClassName()); d.put("event_type", e.getEventType()); d.put("event_time_ms", e.getTimeStamp());
                ProbeLog.write(this, session, "usage_event", d);
            }
            lastUsageQuery = now;
        } catch (Exception e) { ProbeLog.write(this, session, "usage_unavailable", ProbeLog.obj("error", e.toString())); }
    }
    @Override public void onDestroy() { handler.removeCallbacks(sampler); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
