package com.projectivybridge.labprobe;

import android.app.Activity;
import android.app.AppOpsManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.View;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private TextView status;
    private boolean usageGranted() {
        try { AppOpsManager a=(AppOpsManager)getSystemService(Context.APP_OPS_SERVICE); int m=a.checkOpNoThrow("android:get_usage_stats", android.os.Process.myUid(), getPackageName()); return m==AppOpsManager.MODE_ALLOWED; }
        catch(Exception e){ return false; }
    }
    private void refresh() { status.setText("Sonda local pronta\nAcesso a Usage Stats: " + (usageGranted()?"concedido":"não concedido") + "\nAcessibilidade: configure opcionalmente nas configurações do Fire TV.\n\nA sonda não intercepta diretamente a tecla HOME. Registra amostras de memória e eventos de atividade/janela que o sistema disponibilizar."); }
    private Button button(String text, Runnable r) { Button b=new Button(this); b.setText(text); b.setAllCaps(false); b.setOnClickListener(v->r.run()); return b; }
    @Override public void onCreate(Bundle b) { super.onCreate(b);
        LinearLayout root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(28,24,28,24); root.setBackgroundColor(Color.rgb(18,24,34));
        TextView title=new TextView(this); title.setText("BRIDGE LAB · SONDA"); title.setTextColor(Color.WHITE); title.setTextSize(22); title.setTypeface(null, Typeface.BOLD); root.addView(title);
        TextView sub=new TextView(this); sub.setText("Coleta local complementar — modo passivo"); sub.setTextColor(Color.LTGRAY); sub.setPadding(0,8,0,18); root.addView(sub);
        status=new TextView(this); status.setTextColor(Color.WHITE); status.setTextSize(15); status.setPadding(0,8,0,18); root.addView(status);
        root.addView(button("Conceder acesso a Usage Stats", ()->{ try { startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)); } catch(Exception e){} }));
        root.addView(button("Configurar acessibilidade (opcional)", ()->{ try { startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); } catch(Exception e){} }));
        root.addView(button("Iniciar coleta local", ()->{ Intent i=new Intent(this,ProbeService.class); i.setAction(ProbeService.ACTION_START); i.putExtra(ProbeService.EXTRA_SESSION,"manual_"+System.currentTimeMillis()); if(Build.VERSION.SDK_INT>=26) startForegroundService(i); else startService(i); status.setText("Coleta ativa. Para interromper, use o botão abaixo."); }));
        root.addView(button("Parar coleta local", ()->{ Intent i=new Intent(this,ProbeService.class); i.setAction(ProbeService.ACTION_STOP); startService(i); refresh(); }));
        root.addView(button("Abrir pasta de dados", ()->{ ProbeLog.write(this,"standalone","probe_opened_folder",new JSONObject()); status.setText("Os registros ficam em Android/data/com.projectivybridge.labprobe/files/sessions. O Laboratório Windows pode baixá-los via ADB."); }));
        setContentView(root); refresh();
    }
    @Override protected void onResume(){super.onResume(); if(status!=null) refresh();}
}
