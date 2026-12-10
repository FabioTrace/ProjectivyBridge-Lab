package com.projectivybridge.labprobe;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;

public class MainActivity extends Activity {
    private static final int BG_CANVAS = Color.rgb(14, 20, 29);
    private static final int BG_CARD = Color.rgb(22, 32, 46);
    private static final int BORDER_SUBTLE = Color.rgb(38, 53, 73);
    private static final int ACCENT_BLUE = Color.rgb(56, 189, 248);
    private static final int ACCENT_GREEN = Color.rgb(31, 130, 99);
    private static final int ACCENT_RED = Color.rgb(158, 63, 63);
    private static final int BTN_BASE = Color.rgb(30, 43, 61);
    private static final int BTN_FOCUS = Color.rgb(36, 62, 92);
    private static final int TEXT_PRIMARY = Color.rgb(241, 245, 249);
    private static final int TEXT_MUTED = Color.rgb(148, 163, 184);

    private TextView usageRow;
    private TextView a11yRow;
    private TextView memRow;
    private TextView sessionRow;
    private TextView feedbackLabel;
    private boolean collecting = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final Runnable refresher = new Runnable() {
        @Override public void run() {
            refresh();
            uiHandler.postDelayed(this, 2000);
        }
    };

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable box(int fill, int stroke, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    private StateListDrawable buttonBg(int normalFill, int focusFill) {
        StateListDrawable s = new StateListDrawable();
        GradientDrawable focused = box(focusFill, ACCENT_BLUE, 8);
        focused.setStroke(dp(2), ACCENT_BLUE);
        GradientDrawable pressed = box(focusFill, ACCENT_BLUE, 8);
        GradientDrawable normal = box(normalFill, BORDER_SUBTLE, 8);
        s.addState(new int[]{android.R.attr.state_focused}, focused);
        s.addState(new int[]{android.R.attr.state_pressed}, pressed);
        s.addState(new int[]{}, normal);
        return s;
    }

    private boolean usageGranted() {
        try {
            AppOpsManager a = (AppOpsManager) getSystemService(Context.APP_OPS_SERVICE);
            int m = a.checkOpNoThrow("android:get_usage_stats", android.os.Process.myUid(), getPackageName());
            return m == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean accessibilityEnabled() {
        try {
            String enabled = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return enabled != null && enabled.contains(getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private int countSessionLines(String sessionId) {
        File f = new File(ProbeLog.sessionDir(this), sessionId + ".jsonl");
        if (!f.exists()) return 0;
        int count = 0;
        try (BufferedReader br = new BufferedReader(new FileReader(f))) {
            while (br.readLine() != null) count++;
        } catch (Exception ignored) { }
        return count;
    }

    private void refresh() {
        boolean usageOk = usageGranted();
        boolean a11yOk = accessibilityEnabled();
        String session = ProbeLog.currentSession(this);
        int lines = countSessionLines(session);

        ActivityManager am = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        long availMb = mi.availMem / (1024L * 1024L);
        long totalMb = mi.totalMem / (1024L * 1024L);
        long pssKb = Debug.getPss();

        usageRow.setText("Usage Stats: " + (usageOk ? "Concedido" : "Pendente"));
        usageRow.setTextColor(usageOk ? Color.rgb(74, 222, 128) : Color.rgb(251, 191, 36));
        a11yRow.setText("Acessibilidade: " + (a11yOk ? "Ativa" : "Opcional (desligada)"));
        a11yRow.setTextColor(a11yOk ? Color.rgb(74, 222, 128) : TEXT_MUTED);
        memRow.setText("RAM livre: " + availMb + " / " + totalMb + " MB  ·  PSS: " + pssKb + " KB");
        sessionRow.setText("Sessão: " + session + "  (" + lines + " eventos)" + (collecting ? "  ·  Ativa" : ""));
    }

    private Button styledButton(String text, int fill, int focusFill, Runnable r) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(TEXT_PRIMARY);
        b.setTextSize(14);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        b.setPadding(dp(16), dp(12), dp(16), dp(12));
        b.setBackground(buttonBg(fill, focusFill));
        b.setFocusable(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(8);
        b.setLayoutParams(lp);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private TextView rowLabel(int color) {
        TextView tv = new TextView(this);
        tv.setTextColor(color);
        tv.setTextSize(14);
        tv.setPadding(0, dp(3), 0, dp(3));
        tv.setSingleLine(true);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        return tv;
    }

    @Override
    public void onCreate(Bundle b) {
        super.onCreate(b);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG_CANVAS);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(24), dp(20), dp(24), dp(24));

        TextView title = new TextView(this);
        title.setText("Bridge Lab Probe");
        title.setTextColor(TEXT_PRIMARY);
        title.setTextSize(22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Coleta passiva local · sem root · sem interceptação de HOME");
        sub.setTextColor(TEXT_MUTED);
        sub.setTextSize(13);
        sub.setPadding(0, dp(2), 0, dp(14));
        root.addView(sub);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(box(BG_CARD, BORDER_SUBTLE, 10));
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        cardLp.bottomMargin = dp(16);
        card.setLayoutParams(cardLp);

        usageRow = rowLabel(TEXT_PRIMARY);
        a11yRow = rowLabel(TEXT_MUTED);
        memRow = rowLabel(ACCENT_BLUE);
        sessionRow = rowLabel(TEXT_PRIMARY);
        card.addView(usageRow);
        card.addView(a11yRow);
        card.addView(memRow);
        card.addView(sessionRow);
        root.addView(card);

        root.addView(styledButton("Conceder Usage Stats", BTN_BASE, BTN_FOCUS, () -> {
            try { startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)); }
            catch (Exception e) { feedbackLabel.setText("Tela Usage Stats indisponível neste aparelho."); }
        }));

        root.addView(styledButton("Configurar Acessibilidade (opcional)", BTN_BASE, BTN_FOCUS, () -> {
            try { startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }
            catch (Exception e) { feedbackLabel.setText("Tela Acessibilidade indisponível neste aparelho."); }
        }));

        root.addView(styledButton("Iniciar coleta local", ACCENT_GREEN, Color.rgb(38, 155, 118), () -> {
            Intent i = new Intent(this, ProbeService.class);
            i.setAction(ProbeService.ACTION_START);
            i.putExtra(ProbeService.EXTRA_SESSION, "manual_" + System.currentTimeMillis());
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
            else startService(i);
            collecting = true;
            feedbackLabel.setText("Coleta ativa. Puxe o JSONL via ADB ao finalizar.");
            refresh();
        }));

        root.addView(styledButton("Parar coleta local", ACCENT_RED, Color.rgb(185, 75, 75), () -> {
            Intent i = new Intent(this, ProbeService.class);
            i.setAction(ProbeService.ACTION_STOP);
            startService(i);
            collecting = false;
            feedbackLabel.setText("Coleta encerrada.");
            refresh();
        }));

        root.addView(styledButton("Limpar sessões antigas", BTN_BASE, BTN_FOCUS, () -> {
            File dir = ProbeLog.sessionDir(this);
            File[] files = dir.listFiles();
            int removed = 0;
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.getName().endsWith(".jsonl") && f.delete()) removed++;
                }
            }
            feedbackLabel.setText(removed + " arquivo(s) .jsonl removido(s) de " + dir.getName() + ".");
            refresh();
        }));

        feedbackLabel = new TextView(this);
        feedbackLabel.setTextColor(TEXT_MUTED);
        feedbackLabel.setTextSize(12);
        feedbackLabel.setPadding(dp(2), dp(8), dp(2), 0);
        feedbackLabel.setText("Destino ADB: Android/data/com.projectivybridge.labprobe/files/sessions");
        root.addView(feedbackLabel);

        scroll.addView(root);
        setContentView(scroll);
        refresh();
    }

    @Override
    protected void onResume() {
        super.onResume();
        uiHandler.removeCallbacks(refresher);
        uiHandler.post(refresher);
    }

    @Override
    protected void onPause() {
        super.onPause();
        uiHandler.removeCallbacks(refresher);
    }
}
