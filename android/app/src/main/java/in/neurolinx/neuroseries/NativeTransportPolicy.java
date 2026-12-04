package in.neurolinx.neuroseries;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Immutable, packaged build targets. No JavaScript argument can widen them. */
public final class NativeTransportPolicy {
    private static final String PRODUCTION_API = "https://neurolinx.in/neuro-series/api";
    private final URI api;
    private static final Set<String> SETUP_POST_PATHS = new HashSet<>(Arrays.asList("/api/wifi/configure", "/configure", "/api/configure", "/wifi"));
    private static final Set<String> SETUP_GET_PATHS = new HashSet<>(Arrays.asList("/info", "/api/device", "/status"));
    private static final String UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

    private NativeTransportPolicy(URI api) { this.api = api; }

    public static NativeTransportPolicy fromConfig(int version, String environment, String apiBaseUrl, String socketUrl, boolean debug) {
        if (version != 1 || environment == null) throw new IllegalArgumentException("Invalid packaged client environment");
        URI api = address(apiBaseUrl);
        String path = api.getRawPath();
        if (!path.matches("(?:/[A-Za-z0-9_-]+)*/api") || apiBaseUrl.endsWith("/")) throw new IllegalArgumentException("Invalid packaged API prefix");
        String host = api.getHost().toLowerCase(Locale.ROOT);
        boolean productionHost = host.equals("neurolinx.in") || host.equals("www.neurolinx.in") || host.equals("api.neurolinx.in");
        switch (environment) {
            case "production":
                if (!PRODUCTION_API.equals(apiBaseUrl)) throw new IllegalArgumentException("Production API target mismatch");
                break;
            case "staging":
                if (!"https".equals(api.getScheme()) || productionHost || loopback(host)) throw new IllegalArgumentException("Staging API target mismatch");
                break;
            case "development":
                if (!debug || productionHost || (!"https".equals(api.getScheme()) && !("http".equals(api.getScheme()) && loopback(host)))) throw new IllegalArgumentException("Development API requires a debug build and an explicit local or secure target");
                break;
            default: throw new IllegalArgumentException("Unknown packaged client environment");
        }
        String expectedSocket = ("https".equals(api.getScheme()) ? "wss" : "ws") + "://" + api.getRawAuthority() + path.substring(0, path.length() - 4) + "/ws";
        if (!expectedSocket.equals(socketUrl)) throw new IllegalArgumentException("Packaged HTTP and socket targets disagree");
        return new NativeTransportPolicy(api);
    }

    public boolean allowsApiRequest(String candidate, String method) {
        try {
            URI target = address(candidate);
            if (!api.getScheme().equals(target.getScheme()) || !api.getRawAuthority().equals(target.getRawAuthority())) return false;
            String path = target.getRawPath(), prefix = api.getRawPath();
            return "GET".equalsIgnoreCase(method) && path.matches(java.util.regex.Pattern.quote(prefix) + "/devices/home/" + UUID + "/pairing-config")
                || "POST".equalsIgnoreCase(method) && path.equals(prefix + "/devices/provision");
        } catch (IllegalArgumentException ignored) { return false; }
    }

    public static boolean allowsSetupRequest(String candidate, String method) {
        try {
            URI target = address(candidate);
            if (!"http".equals(target.getScheme()) || !"192.168.4.1".equals(target.getHost()) || (target.getPort() != -1 && target.getPort() != 80)) return false;
            return "POST".equalsIgnoreCase(method) && SETUP_POST_PATHS.contains(target.getRawPath())
                || "GET".equalsIgnoreCase(method) && SETUP_GET_PATHS.contains(target.getRawPath());
        } catch (IllegalArgumentException ignored) { return false; }
    }

    private static boolean loopback(String host) {
        return host.equals("localhost") || host.equals("127.0.0.1") || host.equals("10.0.2.2") || host.equals("[::1]") || host.equals("::1");
    }

    private static URI address(String value) {
        if (value == null || value.length() > 2048 || value.indexOf('\\') >= 0 || value.indexOf('%') >= 0) throw new IllegalArgumentException("Invalid transport address");
        try {
            URI result = new URI(value);
            if (!result.isAbsolute() || result.getHost() == null || result.getHost().endsWith(".") || !result.getHost().equals(result.getHost().toLowerCase(Locale.ROOT))
                || result.getRawUserInfo() != null || result.getRawQuery() != null || result.getRawFragment() != null
                || !("https".equals(result.getScheme()) || "http".equals(result.getScheme())) || !result.normalize().equals(result)
                || result.getPort() == 0 || result.getPort() > 65535 || result.getPort() < -1) throw new IllegalArgumentException("Invalid transport address");
            return result;
        } catch (java.net.URISyntaxException error) { throw new IllegalArgumentException("Invalid transport address"); }
    }
}
