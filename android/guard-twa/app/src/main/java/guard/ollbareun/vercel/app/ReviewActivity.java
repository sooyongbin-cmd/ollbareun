package guard.ollbareun.vercel.app;

import android.app.Activity;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/** Translucent, short-lived Activity over the TWA. Never modifies attendance or ratings. */
public class ReviewActivity extends Activity {
    private static final long INTERVAL = 7L * 24 * 60 * 60 * 1000;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable requestTimeout = () -> finish();
    private boolean started;
    private boolean resumed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri uri = getIntent().getData();
        if (uri == null || !"olbareum-review".equals(uri.getScheme())
                || !"request".equals(uri.getHost()) || savedInstanceState != null) {
            finish();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (started || isFinishing()) return;
        started = true;

        SharedPreferences prefs = getSharedPreferences("guard_review", MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long last = prefs.getLong("last_request", 0);
        if (last != 0 && now - last < INTERVAL) {
            finish();
            return;
        }
        // A second Activity or a repeated intent cannot exceed the weekly quota.
        if (!prefs.edit().putLong("last_request", now).commit()) {
            finish();
            return;
        }

        try {
            ReviewManager manager = ReviewManagerFactory.create(this);
            handler.postDelayed(requestTimeout, 5000);
            manager.requestReviewFlow().addOnCompleteListener(task -> {
                handler.removeCallbacks(requestTimeout);
                if (isFinishing() || isDestroyed()) return;
                if (!task.isSuccessful() || !resumed) {
                    finish();
                    return;
                }
                try {
                    manager.launchReviewFlow(this, task.getResult())
                            .addOnCompleteListener(result -> finish());
                } catch (RuntimeException error) {
                    finish();
                }
            });
        } catch (RuntimeException error) {
            finish();
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(requestTimeout);
        super.onDestroy();
    }
}
