package com.swingedge.pro;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        spokenAlerts();
    }

    // One channel per spoken alert (web/notify.js uses the same ids). Played as an alarm, so it follows the alarm volume and is heard when the ringer is off.
    private void spokenAlerts() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        AudioAttributes alarm = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
        String[][] all = { { "mstock_ready", "mStock: get ready" }, { "mstock_sell", "mStock: time to sell" }, { "mstock_cancel", "mStock: cancel unsold orders" }, { "mstock_buy", "mStock: time to buy" }, { "mstock_trade", "mStock: monthly review" } };
        for (String[] a : all) {
            NotificationChannel c = new NotificationChannel(a[0], a[1], NotificationManager.IMPORTANCE_HIGH);
            c.setSound(Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/raw/" + a[0]), alarm);
            c.enableVibration(true);
            c.setVibrationPattern(new long[] { 0, 600, 300, 600, 300, 600 });
            nm.createNotificationChannel(c);
        }
    }
}
