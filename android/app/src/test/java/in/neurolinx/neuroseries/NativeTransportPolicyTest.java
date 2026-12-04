package in.neurolinx.neuroseries;

import static org.junit.Assert.*;
import org.junit.Test;

public class NativeTransportPolicyTest {
    private static final String HOME = "00000000-0000-4000-8000-000000000001";
    private static NativeTransportPolicy production() { return NativeTransportPolicy.fromConfig(1, "production", "https://neurolinx.in/neuro-series/api", "wss://neurolinx.in/neuro-series/ws", false); }
    private static NativeTransportPolicy staging() { return NativeTransportPolicy.fromConfig(1, "staging", "https://staging.neurolinx.in/preview/api", "wss://staging.neurolinx.in/preview/ws", false); }
    private static void rejected(String environment, String api, String socket, boolean debug) {
        try { NativeTransportPolicy.fromConfig(1, environment, api, socket, debug); fail("Unexpectedly accepted an inconsistent client environment"); }
        catch (IllegalArgumentException expected) { }
    }

    @Test public void productionPermitsOnlyTheExactPackagedPairingRoutesAndMethods() {
        NativeTransportPolicy policy = production();
        assertTrue(policy.allowsApiRequest("https://neurolinx.in/neuro-series/api/devices/home/" + HOME + "/pairing-config", "GET"));
        assertTrue(policy.allowsApiRequest("https://neurolinx.in/neuro-series/api/devices/provision", "POST"));
        for (String address : new String[] {
            "http://neurolinx.in/neuro-series/api/devices/provision", "https://neurolinx.in.attacker.invalid/neuro-series/api/devices/provision",
            "https://attacker.invalid/neuro-series/api/devices/provision", "https://neurolinx.in@attacker.invalid/neuro-series/api/devices/provision",
            "https://neurolinx.in:444/neuro-series/api/devices/provision", "https://neurolinx.in/neuro-series/api/devices/provision?redirect=evil",
            "https://neurolinx.in/neuro-series/api/devices/provision#fragment", "https://neurolinx.in/neuro-series/api/devices/../devices/provision",
            "https://neurolinx.in/neuro-series/api/devices/%70rovision", "https://neurolinx.in/neuro-series/api/devices/provision/",
            "https://staging.neurolinx.in/neuro-series/api/devices/provision", "https://neurolinx.in/neuro-series/api/auth/logout"
        }) assertFalse(address, policy.allowsApiRequest(address, "POST"));
        assertFalse(policy.allowsApiRequest("https://neurolinx.in/neuro-series/api/devices/provision", "GET"));
        assertFalse(policy.allowsApiRequest("https://neurolinx.in/neuro-series/api/devices/home/------------------------------------/pairing-config", "GET"));
    }

    @Test public void stagingNeverFallsBackToProductionAndRequiresTheMatchingSocketTarget() {
        NativeTransportPolicy policy = staging();
        assertTrue(policy.allowsApiRequest("https://staging.neurolinx.in/preview/api/devices/provision", "POST"));
        assertFalse(policy.allowsApiRequest("https://neurolinx.in/neuro-series/api/devices/provision", "POST"));
        rejected("staging", "https://neurolinx.in/preview/api", "wss://neurolinx.in/preview/ws", false);
        rejected("staging", "https://neurolinx.in./preview/api", "wss://neurolinx.in./preview/ws", false);
        rejected("staging", "https://api.neurolinx.in/preview/api", "wss://api.neurolinx.in/preview/ws", false);
        rejected("staging", "https://www.neurolinx.in/preview/api", "wss://www.neurolinx.in/preview/ws", false);
        rejected("staging", "https://staging.neurolinx.in/preview/api", "wss://neurolinx.in/neuro-series/ws", false);
        rejected("staging", "http://staging.neurolinx.in/preview/api", "ws://staging.neurolinx.in/preview/ws", false);
    }

    @Test public void malformedOrMissingPackagedProfilesFailClosed() {
        for (String environment : new String[] { null, "", "release", "STAGING" }) rejected(environment, "https://staging.neurolinx.in/api", "wss://staging.neurolinx.in/ws", false);
        for (String api : new String[] { null, "", "/api", "https://staging.neurolinx.in/api/", "https://name:password@staging.neurolinx.in/api", "https://staging.neurolinx.in/api?environment=production", "https://staging.neurolinx.in/../api", "https://staging.neurolinx.in/api#fragment" }) rejected("staging", api, "wss://staging.neurolinx.in/ws", false);
        rejected("production", "https://staging.neurolinx.in/api", "wss://staging.neurolinx.in/ws", false);
        try { NativeTransportPolicy.fromConfig(2, "production", "https://neurolinx.in/neuro-series/api", "wss://neurolinx.in/neuro-series/ws", false); fail("Unsupported version accepted"); } catch (IllegalArgumentException expected) { }
    }

    @Test public void insecureDevelopmentTargetsAreDebugOnlyAndLoopbackOnly() {
        for (String host : new String[] { "localhost", "127.0.0.1", "10.0.2.2", "[::1]" }) {
            String api = "http://" + host + ":3056/api", socket = "ws://" + host + ":3056/ws";
            NativeTransportPolicy policy = NativeTransportPolicy.fromConfig(1, "development", api, socket, true);
            assertTrue(policy.allowsApiRequest(api + "/devices/provision", "POST")); rejected("development", api, socket, false);
        }
        rejected("development", "http://attacker.invalid/api", "ws://attacker.invalid/ws", true);
        rejected("development", "https://neurolinx.in/neuro-series/api", "wss://neurolinx.in/neuro-series/ws", true);
    }

    @Test public void setupHttpIsOnlyTheExactAccessPointAndReviewedFirmwareRoutes() {
        for (String path : new String[] { "/api/wifi/configure", "/configure", "/api/configure", "/wifi" }) assertTrue(NativeTransportPolicy.allowsSetupRequest("http://192.168.4.1" + path, "POST"));
        for (String path : new String[] { "/info", "/api/device", "/status" }) assertTrue(NativeTransportPolicy.allowsSetupRequest("http://192.168.4.1" + path, "GET"));
        for (String address : new String[] { "http://192.168.4.1.attacker.invalid/wifi", "http://attacker.invalid/192.168.4.1/wifi", "http://192.168.4.1@attacker.invalid/wifi", "http://192.168.4.10/wifi", "http://192.168.4.1:8080/wifi", "http://192.168.4.1/wifi?next=evil", "http://192.168.4.1/wifi#fragment", "http://192.168.4.1/../wifi", "http://192.168.4.1/%77ifi", "http://192.168.4.1/reset" }) assertFalse(address, NativeTransportPolicy.allowsSetupRequest(address, "POST"));
        assertFalse(NativeTransportPolicy.allowsSetupRequest("http://192.168.4.1/wifi", "DELETE"));
    }
}
