package in.neurolinx.neuroseries;

import android.Manifest;
import android.app.Dialog;
import android.content.Context;
import android.content.BroadcastReceiver;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQ_CODE = 101;
    private BroadcastReceiver wifiScanReceiver;
    private AndroidWifiBridge wifiBridge;

    // Pure request ownership: callbacks from a released/older request can never
    // repopulate its network, even when they were already queued by Android.
    static final class SetupSession<T> {
        private long generation;
        private String ssid = "";
        private String state = "unavailable";
        private String error = "SETUP_NOT_CONNECTED";
        private T network;
        private boolean manual;
        synchronized long begin(String selected) { generation++; ssid = selected; state = "connecting"; error = ""; network = null; manual = false; return generation; }
        synchronized void clear() { generation++; ssid = ""; state = "unavailable"; error = "SETUP_NOT_CONNECTED"; network = null; manual = false; }
        synchronized long generation() { return generation; }
        synchronized String selected() { return ssid; }
        synchronized boolean matches(long request, String selected) { return generation == request && !ssid.isEmpty() && ssid.equals(selected); }
        synchronized boolean available(long request, T value) {
            return available(request, value, false);
        }
        synchronized boolean available(long request, T value, boolean manuallyJoined) {
            if (request != generation || ssid.isEmpty()) return false;
            network = value; state = "connected"; error = ""; manual = manuallyJoined; return true;
        }
        synchronized void failed(long request, String reason) {
            if (request != generation) return;
            generation++; network = null; state = "unavailable"; error = reason;
        }
        synchronized void lost(long request, T value) { if (request == generation && Objects.equals(network, value)) failed(request, "SETUP_NOT_CONNECTED"); }
        synchronized T network(String selected) { return ssid.equals(selected) && "connected".equals(state) ? network : null; }
        synchronized boolean manual(String selected) { return ssid.equals(selected) && manual; }
        synchronized String state(String selected) { return ssid.equals(selected) ? state : "unavailable"; }
        synchronized String error(String selected) { return ssid.equals(selected) ? error : "SETUP_NOT_CONNECTED"; }
    }

    private static final Set<String> SETUP_MODELS = new HashSet<>(Arrays.asList(
        "TP4", "TP6", "TP8", "TP12", "SN", "PN", "GATE", "EM1", "EMS1", "EM3", "EMS3", "IR1", "IRP", "SHUB", "MSEN",
        "MTR", "AQUA", "HP16", "HA1", "CRT", "CRTT", "TNK", "TNKP", "LTCL", "LTRGB", "LTC3", "HUB", "SHA", "CONS", "CUST"
    ));
    static boolean recognizedSetupSsid(String ssid) {
        if (ssid == null || ssid.length() > 32 || ssid.matches(".*[\\r\\n\\x00].*")) return false;
        Matcher match = Pattern.compile("^(?:NEURO[-_](?:BLE[-_])?)?([A-Z0-9]+)[-_]([A-F0-9]{4})$", Pattern.CASE_INSENSITIVE).matcher(ssid);
        return match.matches() && SETUP_MODELS.contains(match.group(1).toUpperCase(java.util.Locale.ROOT));
    }
    static boolean manualRouteMatches(String expected, String reported, String primary, int wifiNetworks) {
        if (!recognizedSetupSsid(expected)) return false;
        boolean redacted = reported == null || reported.isEmpty() || "<unknown ssid>".equals(reported);
        return redacted ? wifiNetworks == 1 && expected.equals(primary) : expected.equals(reported);
    }

    // Native Android Wi-Fi Bridge exposed to WebView JavaScript as window.AndroidWifiBridge
    public class AndroidWifiBridge {
        private final Context context;
        private final NativeTransportPolicy transportPolicy;
        private long lastWifiScanRequest = -31000;
        private final SetupSession<Network> setup = new SetupSession<>();
        private ConnectivityManager.NetworkCallback activeNetworkCallback;
        private final Set<java.net.HttpURLConnection> setupConnections = new HashSet<>();
        private boolean destroyed;

        public AndroidWifiBridge(Context context) {
            this.context = context;
            NativeTransportPolicy packaged = null;
            try (java.io.InputStream input = context.getAssets().open("public/client-environment.json")) {
                java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[1024]; int length;
                while ((length = input.read(buffer)) != -1) {
                    if (bytes.size() + length > 8192) throw new IllegalArgumentException("Packaged client environment is too large");
                    bytes.write(buffer, 0, length);
                }
                JSONObject config = new JSONObject(bytes.toString("UTF-8"));
                boolean debug = (context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
                packaged = NativeTransportPolicy.fromConfig(config.getInt("version"), config.getString("environment"), config.getString("apiBaseUrl"), config.getString("socketUrl"), debug);
            } catch (Exception ignored) {
                android.util.Log.w("AndroidWifiBridge", "Packaged API transport policy is unavailable; native API requests are disabled.");
            }
            this.transportPolicy = packaged;
        }

        @JavascriptInterface
        public String getConnectedSsid() {
            try {
                // Android 10+ (API 29+) ConnectivityManager transport check
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (cm != null) {
                        Network activeNetwork = cm.getActiveNetwork();
                        if (activeNetwork != null) {
                            NetworkCapabilities capabilities = cm.getNetworkCapabilities(activeNetwork);
                            if (capabilities != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                                    && capabilities.getTransportInfo() instanceof WifiInfo) {
                                WifiInfo wifiInfo = (WifiInfo) capabilities.getTransportInfo();
                                if (wifiInfo != null && wifiInfo.getSSID() != null) {
                                    String ssid = wifiInfo.getSSID().replace("\"", "").trim();
                                    if (!ssid.equals("<unknown ssid>") && !ssid.isEmpty()) {
                                        android.util.Log.d("AndroidWifiBridge", "getConnectedSsid (TransportInfo): " + ssid);
                                        return ssid;
                                    }
                                }
                            }
                        }
                    }
                }

                // Fallback to WifiManager
                WifiManager wm = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    WifiInfo info = wm.getConnectionInfo();
                    if (info != null && info.getSSID() != null) {
                        String ssid = info.getSSID().replace("\"", "").trim();
                        if (!ssid.equals("<unknown ssid>") && !ssid.isEmpty()) {
                            android.util.Log.d("AndroidWifiBridge", "getConnectedSsid (WifiManager): " + ssid);
                            return ssid;
                        }
                    }
                }
            } catch (Exception e) {
                android.util.Log.e("AndroidWifiBridge", "getConnectedSsid error: " + e.getMessage());
            }
            return "";
        }

        @JavascriptInterface
        public String getScanResults() {
            return getSetupScanResults(true);
        }

        @JavascriptInterface
        public synchronized String getSetupScanResults(boolean refresh) {
            try {
                WifiManager wm = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    try {
                        long now = SystemClock.elapsedRealtime();
                        if (refresh && now - lastWifiScanRequest >= 31000) {
                            lastWifiScanRequest = now;
                            wm.startScan();
                        }
                    } catch (Exception ignored) {}
                    List<ScanResult> results = wm.getScanResults();
                    JSONArray arr = new JSONArray();
                    if (results != null) {
                        for (ScanResult r : results) {
                            if (r.SSID != null && !r.SSID.isEmpty()) {
                                JSONObject obj = new JSONObject();
                                obj.put("ssid", r.SSID);
                                obj.put("bssid", r.BSSID);
                                obj.put("level", r.level);
                                obj.put("frequency", r.frequency);
                                arr.put(obj);
                            }
                        }
                    }
                    android.util.Log.d("AndroidWifiBridge", "getScanResults returning " + arr.length() + " items");
                    return arr.toString();
                }
            } catch (Exception e) {
                android.util.Log.e("AndroidWifiBridge", "getScanResults error: " + e.getMessage(), e);
            }
            return "[]";
        }

        @JavascriptInterface
        public void openWifiSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public boolean isLocationEnabled() {
            try {
                android.location.LocationManager lm = (android.location.LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        return lm.isLocationEnabled();
                    } else {
                        return lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) ||
                               lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER);
                    }
                }
            } catch (Exception e) {
                e.printStackTrace();
            }
            return true;
        }

        @JavascriptInterface
        public void openLocationSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public synchronized String getSetupConnectionState(String ssid) {
            Network network = setup.network(ssid);
            if (network != null && setup.manual(ssid)) {
              try {
                ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (manager == null || !manualRouteMatches(ssid, network, manager)) setup.lost(setup.generation(), network);
              } catch (SecurityException error) { setup.failed(setup.generation(), "PERMISSION_DENIED"); }
            }
            return setup.state(ssid);
        }

        @JavascriptInterface
        public String getSetupConnectionError(String ssid) {
            return setup.error(ssid);
        }

        @JavascriptInterface
        public synchronized void connectToWifi(String ssid, String password) {
            if (destroyed) return;
            unbindProcessFromNetwork();
            final long generation = setup.begin(ssid == null ? "" : ssid);
            if (!recognizedSetupSsid(ssid)) { setup.failed(generation, "SETUP_NOT_CONNECTED"); return; }
            try {
                WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi == null || !wifi.isWifiEnabled()) { setup.failed(generation, "WIFI_DISABLED"); return; }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    android.net.wifi.WifiNetworkSpecifier.Builder builder = new android.net.wifi.WifiNetworkSpecifier.Builder()
                        .setSsid(ssid);
                    if (password != null && !password.isEmpty()) {
                        builder.setWpa2Passphrase(password);
                    }
                    android.net.wifi.WifiNetworkSpecifier specifier = builder.build();

                    android.net.NetworkRequest request = new android.net.NetworkRequest.Builder()
                        .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                        .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        .setNetworkSpecifier(specifier)
                        .build();

                    ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (cm != null) {
                        activeNetworkCallback = new ConnectivityManager.NetworkCallback() {
                            @Override
                            public void onAvailable(Network network) {
                                setup.available(generation, network);
                                // The setup HTTP bridge uses this network directly. Keep
                                // the process on the normal route for authenticated API calls.
                            }

                            @Override
                            public void onLost(Network network) {
                                setup.lost(generation, network);
                            }

                            @Override
                            public void onUnavailable() {
                                // Android does not distinguish decline, timeout and
                                // an unavailable AP here; never diagnose router passwords.
                                setup.failed(generation, "USER_DECLINED_OR_UNAVAILABLE");
                            }
                        };
                        cm.requestNetwork(request, activeNetworkCallback, 18000);
                        return;
                    }
                }
            } catch (SecurityException error) {
                setup.failed(generation, "PERMISSION_DENIED");
                return;
            } catch (Exception error) {
                setup.failed(generation, "USER_DECLINED_OR_UNAVAILABLE");
                return;
            }
            setup.failed(generation, "USER_DECLINED_OR_UNAVAILABLE");
            openWifiSettings();
        }

        @JavascriptInterface
        public boolean bindProcessToWifi() {
            // Local HTTP uses its exact Network directly. Never steal the app's
            // process route from cellular/home internet during device setup.
            try { return resolveSetupNetwork(setup.selected()) != null; } catch (Exception ignored) { return false; }
        }

        @JavascriptInterface
        public synchronized boolean unbindProcessFromNetwork() {
            setup.clear();
            ConnectivityManager.NetworkCallback previous = activeNetworkCallback;
            activeNetworkCallback = null;
            for (java.net.HttpURLConnection connection : new ArrayList<>(setupConnections)) { try { connection.disconnect(); } catch (Exception ignored) {} }
            setupConnections.clear();
            try {
                ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) {
                    if (previous != null) {
                        try {
                            cm.unregisterNetworkCallback(previous);
                            android.util.Log.d("AndroidWifiBridge", "activeNetworkCallback unregistered successfully");
                        } catch (Exception ignored) {}
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        boolean result = cm.bindProcessToNetwork(null);
                        android.util.Log.d("AndroidWifiBridge", "unbindProcessFromNetwork result: " + result);
                        return result;
                    }
                }
            } catch (Exception e) {
                e.printStackTrace();
            }
            return false;
        }

        synchronized void destroy() { destroyed = true; unbindProcessFromNetwork(); }

        private final class SetupFailure extends Exception {
            final String code;
            SetupFailure(String code) { super(code); this.code = code; }
        }

        private String networkSsid(NetworkCapabilities capabilities) {
            if (capabilities != null && capabilities.getTransportInfo() instanceof WifiInfo) {
                String value = ((WifiInfo) capabilities.getTransportInfo()).getSSID();
                if (value != null && value.length() >= 2 && value.charAt(0) == 34 && value.charAt(value.length() - 1) == 34) value = value.substring(1, value.length() - 1);
                return value;
            }
            return null;
        }

        private synchronized Network resolveSetupNetwork(String ssid) throws SetupFailure {
            if (destroyed) throw new SetupFailure("REQUEST_CANCELLED");
            if (!recognizedSetupSsid(ssid) || (!setup.selected().isEmpty() && !setup.selected().equals(ssid))) throw new SetupFailure("SETUP_NOT_CONNECTED");
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (manager == null) throw new SetupFailure("SETUP_NOT_CONNECTED");
            Network tracked = setup.network(ssid);
            if (tracked != null) {
                if (!setup.manual(ssid)) return tracked;
                if (manualRouteMatches(ssid, tracked, manager)) return tracked;
                setup.lost(setup.generation(), tracked);
                throw new SetupFailure("SETUP_NOT_CONNECTED");
            }
            WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi == null || !wifi.isWifiEnabled()) throw new SetupFailure("WIFI_DISABLED");
            List<Network> candidates = new ArrayList<>();
            for (Network network : manager.getAllNetworks()) {
                NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
                if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                candidates.add(network);
                if (ssid.equals(networkSsid(capabilities))) return rememberManualNetwork(ssid, network);
            }
            // Redacted older Android SSIDs are safe only with one Wi-Fi route.
            if (candidates.size() == 1) {
                Network candidate = candidates.get(0);
                if (MainActivity.manualRouteMatches(ssid, networkSsid(manager.getNetworkCapabilities(candidate)), getConnectedSsid(), 1)) return rememberManualNetwork(ssid, candidate);
            }
            throw new SetupFailure("SETUP_NOT_CONNECTED");
        }

        private boolean manualRouteMatches(String ssid, Network network, ConnectivityManager manager) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return false;
            int wifiNetworks = 0;
            for (Network candidate : manager.getAllNetworks()) {
                NetworkCapabilities info = manager.getNetworkCapabilities(candidate);
                if (info != null && info.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !info.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) wifiNetworks++;
            }
            return MainActivity.manualRouteMatches(ssid, networkSsid(capabilities), getConnectedSsid(), wifiNetworks);
        }

        private Network rememberManualNetwork(String ssid, Network network) {
            // A manual join is a new ownership generation too. Late callbacks
            // from the preceding declined/timed-out request must be ignored.
            long generation = setup.begin(ssid);
            setup.available(generation, network, true);
            return network;
        }

        private String setupError(String code) {
            try {
                JSONObject error = new JSONObject();
                error.put("status", 0); error.put("ok", false); error.put("code", code); error.put("error", code);
                return error.toString();
            } catch (Exception ignored) { return "{}"; }
        }

        private String localRequest(String ssid, String urlString, String body) {
            java.net.HttpURLConnection connection = null;
            long generation = -1;
            try {
                java.net.URL url = new java.net.URL(urlString);
                if (!NativeTransportPolicy.allowsSetupRequest(urlString, body == null ? "GET" : "POST")) throw new SetupFailure("SETUP_NOT_CONNECTED");
                Network network;
                synchronized (this) { network = resolveSetupNetwork(ssid); generation = setup.generation(); }
                connection = (java.net.HttpURLConnection) network.openConnection(url);
                synchronized (this) {
                    if (!setup.matches(generation, ssid)) throw new SetupFailure("REQUEST_CANCELLED");
                    setupConnections.add(connection);
                }
                connection.setInstanceFollowRedirects(false);
                connection.setRequestMethod(body == null ? "GET" : "POST");
                connection.setRequestProperty("Accept", "application/json");
                connection.setConnectTimeout(5000); connection.setReadTimeout(7000);
                if (body != null) {
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setDoOutput(true);
                    byte[] bytes = body.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    try (java.io.OutputStream output = connection.getOutputStream()) { output.write(bytes); }
                }
                int status = connection.getResponseCode();
                java.io.InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
                StringBuilder response = new StringBuilder();
                if (stream != null) try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(stream, java.nio.charset.StandardCharsets.UTF_8))) {
                    String line; while ((line = reader.readLine()) != null) response.append(line);
                }
                if (!setup.matches(generation, ssid)) throw new SetupFailure("REQUEST_CANCELLED");
                JSONObject result = new JSONObject();
                result.put("status", status); result.put("ok", status >= 200 && status < 300); result.put("body", response.toString());
                return result.toString();
            } catch (SetupFailure failure) { return setupError(failure.code); }
            catch (SecurityException failure) { return setupError("PERMISSION_DENIED"); }
            catch (Exception failure) {
                if (generation >= 0 && !setup.matches(generation, ssid)) return setupError("REQUEST_CANCELLED");
                String message = failure.getMessage();
                return setupError(message != null && (message.contains("EPERM") || message.contains("Operation not permitted")) ? "VPN_BLOCKED" : "NETWORK_ERROR");
            } finally {
                if (connection != null) { synchronized (this) { setupConnections.remove(connection); } connection.disconnect(); }
            }
        }

        @JavascriptInterface
        public String httpPost(String urlString, String jsonBody) { return localRequest(setup.selected(), urlString, jsonBody == null ? "" : jsonBody); }

        @JavascriptInterface
        public String httpPostForSsid(String ssid, String urlString, String jsonBody) { return localRequest(ssid, urlString, jsonBody == null ? "" : jsonBody); }

        @JavascriptInterface
        public String httpGet(String urlString) { return localRequest(setup.selected(), urlString, null); }

        @JavascriptInterface
        public String httpGetForSsid(String ssid, String urlString) { return localRequest(ssid, urlString, null); }

        @JavascriptInterface
        public boolean hasInternetConnection() {
            try {
                ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    for (Network net : cm.getAllNetworks()) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                        if (caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                            return true;
                        }
                    }
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public int getNavigationBarHeight() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    android.view.WindowInsets insets = getWindow().getDecorView().getRootWindowInsets();
                    if (insets != null) {
                        android.graphics.Insets nav = insets.getInsets(android.view.WindowInsets.Type.navigationBars());
                        float density = context.getResources().getDisplayMetrics().density;
                        return Math.round(nav.bottom / density);
                    }
                }
                int resourceId = context.getResources().getIdentifier("navigation_bar_height", "dimen", "android");
                if (resourceId > 0) {
                    int px = context.getResources().getDimensionPixelSize(resourceId);
                    float density = context.getResources().getDisplayMetrics().density;
                    return Math.round(px / density);
                }
            } catch (Exception ignored) {}
            return 0;
        }

        @JavascriptInterface
        public boolean isGestureNavigation() {
            try {
                int navMode = Settings.Secure.getInt(context.getContentResolver(), "navigation_mode", 0);
                return navMode == 2;
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public int getStatusBarHeight() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    android.view.WindowInsets insets = getWindow().getDecorView().getRootWindowInsets();
                    if (insets != null) {
                        android.graphics.Insets sb = insets.getInsets(android.view.WindowInsets.Type.statusBars());
                        float density = context.getResources().getDisplayMetrics().density;
                        if (sb.top > 0) {
                            return Math.round(sb.top / density);
                        }
                    }
                }
                int resourceId = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
                if (resourceId > 0) {
                    int px = context.getResources().getDimensionPixelSize(resourceId);
                    float density = context.getResources().getDisplayMetrics().density;
                    return Math.round(px / density);
                }
            } catch (Exception ignored) {}
            return 28;
        }

        @JavascriptInterface
        public String nativeApiCall(String urlString, String method, String jsonBody, String authToken) {
            android.util.Log.d("AndroidWifiBridge", "Native pairing API request received");
            java.net.HttpURLConnection conn = null;
            try {
                if (transportPolicy == null || !transportPolicy.allowsApiRequest(urlString, method)) throw new IllegalArgumentException("Invalid pairing API address for this build");
                ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                Network targetInternetNet = null;
                if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    // Try to unbind from any dead local SoftAP first
                    unbindProcessFromNetwork();

                    // Wait up to 3 seconds for Android OS to finish re-associating with home Wi-Fi or LTE
                    for (int waitCount = 0; waitCount < 6; waitCount++) {
                        for (Network net : cm.getAllNetworks()) {
                            NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                            if (caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                                targetInternetNet = net;
                                break;
                            }
                        }
                        if (targetInternetNet != null) break;
                        try {
                            Thread.sleep(500);
                        } catch (InterruptedException ignored) {}
                    }
                    android.util.Log.d("AndroidWifiBridge", "nativeApiCall resolved targetInternetNet: " + targetInternetNet);
                }

                java.net.URL url = new java.net.URL(urlString);
                if (targetInternetNet != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    conn = (java.net.HttpURLConnection) targetInternetNet.openConnection(url);
                    android.util.Log.d("AndroidWifiBridge", "nativeApiCall opened connection via internet network: " + targetInternetNet);
                } else {
                    conn = (java.net.HttpURLConnection) url.openConnection();
                }

                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod(method.toUpperCase());
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Accept", "application/json");
                if (authToken != null && !authToken.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + authToken);
                }
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(10000);

                if ("POST".equalsIgnoreCase(method) || "PATCH".equalsIgnoreCase(method) || "PUT".equalsIgnoreCase(method)) {
                    conn.setDoOutput(true);
                    if (jsonBody != null) {
                        byte[] input = jsonBody.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                        try (java.io.OutputStream os = conn.getOutputStream()) {
                            os.write(input, 0, input.length);
                        }
                    }
                }

                int code = conn.getResponseCode();
                java.io.InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                String responseText = "";
                if (is != null) {
                    java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(is, java.nio.charset.StandardCharsets.UTF_8));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line);
                    }
                    reader.close();
                    responseText = sb.toString();
                }
                JSONObject res = new JSONObject();
                res.put("status", code);
                res.put("ok", code >= 200 && code < 300);
                res.put("body", responseText);
                android.util.Log.d("AndroidWifiBridge", "nativeApiCall success: " + code);
                return res.toString();
            } catch (Exception e) {
                android.util.Log.e("AndroidWifiBridge", "nativeApiCall exception: " + e.getMessage(), e);
                try {
                    JSONObject err = new JSONObject();
                    err.put("status", 0);
                    err.put("ok", false);
                    err.put("error", e.getMessage() != null ? e.getMessage() : e.toString());
                    return err.toString();
                } catch (Exception ignored) {}
                return "{\"status\":0,\"ok\":false,\"error\":\"Network error\"}";
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        @JavascriptInterface
        public void setSystemIconsBlack() {
            applySystemBarsAppearance();
        }
    }

    public void applySystemBarsAppearance() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    // Set status bar and navigation bar background color to light blue theme #eaf5fa
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        getWindow().setStatusBarColor(android.graphics.Color.parseColor("#eaf5fa"));
                        getWindow().setNavigationBarColor(android.graphics.Color.parseColor("#eaf5fa"));
                    }

                    // Android 11+ (API 30+) WindowInsetsController
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        android.view.WindowInsetsController controller = getWindow().getInsetsController();
                        if (controller != null) {
                            int appearance = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                                             android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                            controller.setSystemBarsAppearance(appearance, appearance);
                        }
                    } else {
                        // Android 8.0+ (API 26+) / Android 6.0+ (API 23+)
                        int flags = getWindow().getDecorView().getSystemUiVisibility();
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        }
                        getWindow().getDecorView().setSystemUiVisibility(flags);
                    }
                } catch (Exception e) {
                    android.util.Log.e("MainActivity", "applySystemBarsAppearance error: " + e.getMessage());
                }
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        applySystemBarsAppearance();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applySystemBarsAppearance();
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceFeaturesPlugin.class);
        super.onCreate(savedInstanceState);
        
        // Ensure status bar and navigation bar have black/dark icons on light background
        applySystemBarsAppearance();
        
        // Runtime camera, location, and Wi-Fi permissions for Android 6.0+ (API 23+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            String[] perms;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                perms = new String[]{
                    Manifest.permission.CAMERA,
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                    Manifest.permission.NEARBY_WIFI_DEVICES
                };
            } else {
                perms = new String[]{
                    Manifest.permission.CAMERA,
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                };
            }
            ActivityCompat.requestPermissions(this, perms, CAMERA_PERMISSION_REQ_CODE);
        }

        // Configure WebView settings on Capacitor Bridge
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();

            // Register native Android Wi-Fi Bridge
            wifiBridge = new AndroidWifiBridge(MainActivity.this);
            webView.addJavascriptInterface(wifiBridge, "AndroidWifiBridge");
            wifiScanReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    webView.post(() -> webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('neuro-wifi-scan-results'));", null));
                }
            };
            IntentFilter scanFilter = new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(wifiScanReceiver, scanFilter, Context.RECEIVER_EXPORTED);
            } else {
                registerReceiver(wifiScanReceiver, scanFilter);
            }

            // 1. Enable DOM Storage, JavaScript & Multi-Window support
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setSupportMultipleWindows(true);
            settings.setJavaScriptCanOpenWindowsAutomatically(true);

            // AP setup uses the per-network native HTTP bridge. Web content
            // must not turn arbitrary HTTP destinations into mixed-content loads.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            }

            // 2. Google OAuth Compatibility: Strip 'wv' and 'Version/4.0' to prevent 403 disallowed_useragent
            String defaultUa = settings.getUserAgentString();
            final String cleanUa = defaultUa.replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s+", "");
            settings.setUserAgentString(cleanUa);

            // 3. Accept cookies for Google Sign-In session handling
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            // 4. WebChromeClient for Camera permissions & Google Sign-In popup modal support
            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    MainActivity.this.runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            request.grant(request.getResources());
                        }
                    });
                }

                @Override
                public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                    final Dialog dialog = new Dialog(MainActivity.this, android.R.style.Theme_DeviceDefault_Light_NoActionBar_Fullscreen);
                    final WebView popupWebView = new WebView(MainActivity.this);

                    WebSettings popupSettings = popupWebView.getSettings();
                    popupSettings.setJavaScriptEnabled(true);
                    popupSettings.setDomStorageEnabled(true);
                    popupSettings.setDatabaseEnabled(true);
                    popupSettings.setSupportMultipleWindows(true);
                    popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                    popupSettings.setUserAgentString(cleanUa);

                    CookieManager.getInstance().setAcceptCookie(true);
                    CookieManager.getInstance().setAcceptThirdPartyCookies(popupWebView, true);

                    popupWebView.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                            return false;
                        }
                    });

                    popupWebView.setWebChromeClient(new WebChromeClient() {
                        @Override
                        public void onCloseWindow(WebView window) {
                            dialog.dismiss();
                            popupWebView.destroy();
                        }
                    });

                    dialog.setContentView(popupWebView, new ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, 
                        ViewGroup.LayoutParams.MATCH_PARENT
                    ));
                    dialog.setOnCancelListener(dialogInterface -> {
                        popupWebView.destroy();
                    });
                    dialog.show();

                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(popupWebView);
                    resultMsg.sendToTarget();
                    return true;
                }
            });
        }
    }
    @Override
    public void onDestroy() {
        if (wifiBridge != null) { wifiBridge.destroy(); wifiBridge = null; }
        if (wifiScanReceiver != null) {
            unregisterReceiver(wifiScanReceiver);
            wifiScanReceiver = null;
        }
        super.onDestroy();
    }
}
