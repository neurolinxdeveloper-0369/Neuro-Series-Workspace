package in.neurolinx.neuroseries;

import static org.junit.Assert.*;
import org.junit.Test;

public class SetupSessionTest {
    @Test public void releaseRejectsAlreadyQueuedAvailabilityCallback() {
        MainActivity.SetupSession<String> state = new MainActivity.SetupSession<>();
        long request = state.begin("NEURO-TP8-ABCD");
        state.clear();
        assertFalse(state.available(request, "old-network"));
        assertNull(state.network("NEURO-TP8-ABCD"));
        assertEquals("unavailable", state.state("NEURO-TP8-ABCD"));
        assertEquals("SETUP_NOT_CONNECTED", state.error("NEURO-TP8-ABCD"));
    }

    @Test public void switchingSelectedDeviceCannotReuseThePreviousNetworkOrFailure() {
        MainActivity.SetupSession<String> state = new MainActivity.SetupSession<>();
        long first = state.begin("NEURO-TP8-ABCD");
        assertTrue(state.available(first, "first-network"));
        long second = state.begin("NEURO-TP4-1234");
        assertTrue(state.available(second, "second-network"));
        state.failed(first, "USER_DECLINED_OR_UNAVAILABLE");
        state.lost(first, "first-network");
        assertFalse(state.available(first, "late-first-network"));
        assertNull(state.network("NEURO-TP8-ABCD"));
        assertEquals("second-network", state.network("NEURO-TP4-1234"));
        assertEquals("", state.error("NEURO-TP4-1234"));
    }

    @Test public void manualRetryOfSameSsidRejectsOldDeclineAndLostCallbacks() {
        MainActivity.SetupSession<String> state = new MainActivity.SetupSession<>();
        long first = state.begin("NEURO-TP8-ABCD");
        state.failed(first, "USER_DECLINED_OR_UNAVAILABLE");
        assertEquals("USER_DECLINED_OR_UNAVAILABLE", state.error("NEURO-TP8-ABCD"));
        assertFalse(state.available(first, "late-unavailable-request"));
        long retry = state.begin("NEURO-TP8-ABCD");
        assertTrue(state.available(retry, "manual-network", true));
        state.failed(first, "USER_DECLINED_OR_UNAVAILABLE");
        assertEquals("connected", state.state("NEURO-TP8-ABCD"));
        assertTrue(state.manual("NEURO-TP8-ABCD"));
        assertEquals("manual-network", state.network("NEURO-TP8-ABCD"));
    }

    @Test public void lostOldNetworkDoesNotClearNewNetworkForTheSameRequest() {
        MainActivity.SetupSession<String> state = new MainActivity.SetupSession<>();
        long request = state.begin("NEURO-TP8-ABCD");
        state.available(request, "first-network");
        state.available(request, "replacement-network");
        state.lost(request, "first-network");
        assertEquals("replacement-network", state.network("NEURO-TP8-ABCD"));
        state.lost(request, "replacement-network");
        assertNull(state.network("NEURO-TP8-ABCD"));
        assertEquals("SETUP_NOT_CONNECTED", state.error("NEURO-TP8-ABCD"));
    }

    @Test public void networkLookupAndCancellationProofRequireExactSelectedSsid() {
        MainActivity.SetupSession<String> state = new MainActivity.SetupSession<>();
        long request = state.begin("NEURO-TP8-ABCD"); state.available(request, "device-network");
        assertNull(state.network("HomeRouter"));
        assertNull(state.network("NEURO-TP8-ABCE"));
        assertFalse(state.matches(request, "NEURO-TP8-ABCE"));
        state.clear();
        assertFalse(state.matches(request, "NEURO-TP8-ABCD"));
        assertNull(state.network("NEURO-TP8-ABCD"));
    }

    @Test public void setupSsidPolicyAcceptsKnownFormatsAndRejectsRouterOrMalformedNames() {
        for (String name : new String[] { "NEURO-TP8-ABCD", "TP4_1234", "NEURO_BLE_PN_AB12", "neuro-shub-abcd" }) assertTrue(name, MainActivity.recognizedSetupSsid(name));
        for (String name : new String[] { "HomeRouter", "NETGEAR-1234", "NEURO-TP8-ABCDE", "NEURO-TP8-ABCD\n", "NEURO-TP8-ABCD\0", "NEURO-TP8-ABCD.attacker" }) assertFalse(name, MainActivity.recognizedSetupSsid(name));
    }

    @Test public void manualRouteRechecksExactSsidEvenWhenAndroidReusesTheSameNetwork() {
        String selected = "NEURO-TP8-ABCD";
        assertTrue(MainActivity.manualRouteMatches(selected, selected, "OtherPrimaryWiFi", 2));
        assertFalse(MainActivity.manualRouteMatches(selected, "HomeRouter", selected, 1));
        assertFalse(MainActivity.manualRouteMatches(selected, "NEURO-TP8-ABCE", selected, 1));
        assertTrue(MainActivity.manualRouteMatches(selected, "<unknown ssid>", selected, 1));
        assertTrue(MainActivity.manualRouteMatches(selected, null, selected, 1));
        assertFalse(MainActivity.manualRouteMatches(selected, null, "HomeRouter", 1));
        assertFalse(MainActivity.manualRouteMatches(selected, null, selected, 2));
        assertFalse(MainActivity.manualRouteMatches(selected, null, selected, 0));
    }
}
