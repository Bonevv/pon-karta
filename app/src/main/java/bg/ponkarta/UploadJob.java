package bg.ponkarta;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Качва непратените промени, след като приложението е затворено.
 * Включва се от Настройки → Синхронизация (по подразбиране е изключено).
 *
 * Приложението подготвя готовите заявки при излизане. Android ги праща, когато има интернет.
 * Промените остават отбелязани като непратени и в приложението, докато то само не
 * синхронизира — така нищо не се губи, ако качването във фона не успее.
 */
public class UploadJob extends JobService {
    private static final int JOB_ID = 4711;
    private static final String PREFS = "bg_upload";

    static void queue(Context ctx, String urlsJson) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
        p.edit().putString("urls", urlsJson).putLong("queuedAt", System.currentTimeMillis()).apply();
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UploadJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true)
                .build();
        js.schedule(job);
    }

    static void clear(Context ctx) {
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove("urls").apply();
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js != null) js.cancel(JOB_ID);
    }

    /** Кога за последно е качено във фона (0 = никога) */
    static long lastDone(Context ctx) {
        return ctx.getSharedPreferences(PREFS, MODE_PRIVATE).getLong("doneAt", 0);
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            boolean ok = run(getApplicationContext());
            jobFinished(params, !ok);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true; // опитай пак по-късно
    }

    private static boolean run(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
        String urls = p.getString("urls", null);
        if (urls == null) return true;
        // след 3 дни се отказваме — приложението ще ги прати само, когато го отворите
        if (System.currentTimeMillis() - p.getLong("queuedAt", 0) > 3L * 24 * 3600 * 1000) {
            p.edit().remove("urls").apply();
            return true;
        }
        try {
            JSONArray arr = new JSONArray(urls);
            String last = null;
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.getString(i) + "&r=bg" + Long.toString(System.nanoTime(), 36);
                last = get(u);
                if (last == null) return false;
                if (i < arr.length() - 1 && !last.contains("\"ok\":true")) return false;
            }
            if (last == null || !last.contains("\"ok\":true")) return false;
            // ако междувременно е подготвена нова порция, не я трием
            if (urls.equals(p.getString("urls", null))) p.edit().remove("urls").putLong("doneAt", System.currentTimeMillis()).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String get(String url) {
        try {
            String u = url;
            for (int hop = 0; hop < 8; hop++) {
                HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(30000);
                c.setReadTimeout(90000);
                c.setRequestProperty("User-Agent", "PONKarta/" + BuildConfig.VERSION_NAME + " (Android)");
                int status = c.getResponseCode();
                String loc = c.getHeaderField("Location");
                if (status >= 300 && status < 400 && loc != null) {
                    u = new URL(new URL(u), loc).toString();
                    c.disconnect();
                    continue;
                }
                if (status != 200) { c.disconnect(); return null; }
                try (InputStream in = c.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    return new String(out.toByteArray(), StandardCharsets.UTF_8);
                } finally {
                    c.disconnect();
                }
            }
        } catch (Exception e) {
            return null;
        }
        return null;
    }
}
