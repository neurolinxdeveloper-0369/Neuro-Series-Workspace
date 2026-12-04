package in.neurolinx.neuroseries;

import static org.junit.Assert.*;
import java.io.File;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;

/** Source policy checks complement verifyReleaseTransportPolicy's merged outputs. */
public class NativePlatformPolicyTest {
    private static File root() {
        File directory = new File(System.getProperty("user.dir"));
        while (directory != null && !new File(directory, "capacitor.config.ts").isFile()) directory = directory.getParentFile();
        assertNotNull("Repository root is required", directory); return directory;
    }
    private static Document xml(String path) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        return factory.newDocumentBuilder().parse(new File(root(), path));
    }
    private static Element value(Element dictionary, String key) {
        for (Node child = dictionary.getFirstChild(); child != null; child = child.getNextSibling()) {
            if (child instanceof Element && "key".equals(child.getNodeName()) && key.equals(child.getTextContent())) {
                Node next = child.getNextSibling(); while (next != null && !(next instanceof Element)) next = next.getNextSibling();
                return (Element) next;
            }
        }
        return null;
    }
    @Test public void releaseTrustsOnlySystemAuthoritiesAndAllowsOnlyTheExactSetupAddress() throws Exception {
        Document policy = xml("android/app/src/main/res/xml/network_security_config.xml");
        assertEquals("false", ((Element)policy.getElementsByTagName("base-config").item(0)).getAttribute("cleartextTrafficPermitted"));
        assertEquals(1, policy.getElementsByTagName("certificates").getLength());
        assertEquals("system", ((Element)policy.getElementsByTagName("certificates").item(0)).getAttribute("src"));
        assertEquals(0, policy.getElementsByTagName("debug-overrides").getLength());
        assertEquals(1, policy.getElementsByTagName("domain").getLength());
        Element domain = (Element)policy.getElementsByTagName("domain").item(0);
        assertEquals("192.168.4.1", domain.getTextContent()); assertEquals("false", domain.getAttribute("includeSubdomains"));
        assertEquals("true", ((Element)domain.getParentNode()).getAttribute("cleartextTrafficPermitted"));
    }
    @Test public void developmentAuthoritiesAreConfinedToTheDebugResourceOverlay() throws Exception {
        Document policy = xml("android/app/src/debug/res/xml/network_security_config.xml");
        assertEquals("false", ((Element)policy.getElementsByTagName("base-config").item(0)).getAttribute("cleartextTrafficPermitted"));
        Element debug = (Element)policy.getElementsByTagName("debug-overrides").item(0);
        assertNotNull(debug); assertEquals("user", ((Element)debug.getElementsByTagName("certificates").item(0)).getAttribute("src"));
        for (int i = 0; i < policy.getElementsByTagName("domain").getLength(); i++) assertEquals("false", ((Element)policy.getElementsByTagName("domain").item(i)).getAttribute("includeSubdomains"));
    }
    @Test public void iosUsesAnExactAccessPointExceptionWithoutDisablingAtsForPublicTraffic() throws Exception {
        Element dictionary = (Element)xml("ios/App/App/Info.plist").getElementsByTagName("dict").item(0);
        Element ats = value(dictionary, "NSAppTransportSecurity");
        assertNotNull(ats); assertEquals("false", value(ats, "NSAllowsArbitraryLoads").getNodeName());
        assertNull(value(ats, "NSAllowsArbitraryLoadsInWebContent")); assertNull(value(ats, "NSAllowsLocalNetworking"));
        Element exceptions = value(ats, "NSExceptionDomains");
        int keys = 0; for (Node node = exceptions.getFirstChild(); node != null; node = node.getNextSibling()) if (node instanceof Element && "key".equals(node.getNodeName())) keys++;
        assertEquals(1, keys);
        Element ap = value(exceptions, "192.168.4.1"); assertNotNull(ap);
        assertEquals("true", value(ap, "NSExceptionAllowsInsecureHTTPLoads").getNodeName());
        assertEquals("false", value(ap, "NSIncludesSubdomains").getNodeName());
    }
}
