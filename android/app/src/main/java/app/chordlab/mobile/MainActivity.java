package app.chordlab.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class MainActivity extends BridgeActivity {
    private static final int AUDIO_PERMISSION_REQUEST_CODE = 1001;
    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(
            Arrays.asList("localhost", "127.0.0.1")
    );

    private PermissionRequest pendingWebPermissionRequest;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        setTheme(R.style.AppTheme_NoActionBar);
        super.onCreate(savedInstanceState);

        // Ensure system status bar and navigation bar never overlap the WebView content
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        getWindow().setStatusBarColor(android.graphics.Color.parseColor("#1b1e26"));
        getWindow().setNavigationBarColor(android.graphics.Color.parseColor("#1b1e26"));

        // Configure WebView using BridgeWebChromeClient subclass so file choosing AND mic work safely.
        // Only grant RESOURCE_AUDIO_CAPTURE to the bundled Capacitor app origin (never arbitrary origins/resources).
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> handleWebPermissionRequest(request));
                }
            });
        }
    }

    private boolean isTrustedAppOrigin(Uri origin) {
        if (origin == null) return false;
        String scheme = origin.getScheme();
        String host = origin.getHost();
        if (scheme == null) return false;
        if ("capacitor".equalsIgnoreCase(scheme) || "ionic".equalsIgnoreCase(scheme)) {
            return host == null || ALLOWED_HOSTS.contains(host.toLowerCase());
        }
        return ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                && host != null
                && ALLOWED_HOSTS.contains(host.toLowerCase());
    }

    private void handleWebPermissionRequest(final PermissionRequest request) {
        if (!isTrustedAppOrigin(request.getOrigin())) {
            request.deny();
            return;
        }
        List<String> audioOnly = new ArrayList<>();
        for (String res : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                audioOnly.add(res);
            }
        }
        if (audioOnly.isEmpty()) {
            request.deny();
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            request.grant(audioOnly.toArray(new String[0]));
        } else {
            if (pendingWebPermissionRequest != null) {
                pendingWebPermissionRequest.deny();
            }
            pendingWebPermissionRequest = request;
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.RECORD_AUDIO},
                    AUDIO_PERMISSION_REQUEST_CODE
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == AUDIO_PERMISSION_REQUEST_CODE && pendingWebPermissionRequest != null) {
            PermissionRequest req = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                req.deny();
            }
        }
    }
}
