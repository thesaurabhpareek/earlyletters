/**
 * E-S04.refused-region (NS-40-R9, R14; FP-6; docs/design/e2e/E-foundations-and-system-states/DESIGN.md 6c and the screen
 * list): the sign-up hook refused this place, and the person has just typed their code. The existing StateScreen, warm
 * and never an outage or a generic sign-in error: no Try again, no drawing of a map or flag, one line and a quiet reason,
 * with Terms and Get in touch as the two quiet actions (design says Contact us; the content rule forbids "us" in authCopy, so PROPOSED: FP6-3). Nothing is stored and nothing is asked about where the person is.
 * The words are PROPOSED (`authCopy.region`, system.region.*; counsel reads them). Cannot be checked on a device here.
 */
import { brand } from '@scribe/brand';
import { licences } from '@scribe/content';
import * as WebBrowser from 'expo-web-browser';
import { View } from 'react-native';
import { useRef } from 'react';
import { StateScreen } from '@/components/ui/state-screen';
import { authCopy } from '@/lib/auth/copy';
import { fill } from '@/lib/copy';
import { useArrival } from '@/lib/first-run/use-arrival';
import { useHelpLink } from '@/components/settings/help-fallback';
import { mailTarget } from '@/components/settings/help-links.logic';

export function RegionRefusedScreen() {
  const t = authCopy.region;
  const title = fill(t.title, { app: brand.name });
  const block = useRef<View>(null);
  useArrival(block, title, 'regionRefused');
  // Get in touch: a phone that cannot open Mail (no Mail account) gets the address to copy in the same tap (BL-2330).
  const help = useHelpLink();
  return (
    <View ref={block} collapsable={false} style={{ flex: 1 }}>
      <StateScreen
        kind="error"
        title={title}
        body={t.body}
        quiet={[
          { label: t.terms, // A page that will not open changes nothing on this screen (the same rule as the Welcome's links): deliberate, not silent.
          onPress: () => void WebBrowser.openBrowserAsync(brand.web.terms).catch(() => undefined), testID: 'region.terms' },
          { label: t.contact, onPress: () => help.open(mailTarget()), testID: 'region.contact' },
          // DB-IP's CC BY 4.0 licence asks for a link back wherever its lookup is used (BL-553). PROPOSED: CCO and CLO read it.
          { label: licences.geoAttribution.text, onPress: () => void WebBrowser.openBrowserAsync(licences.geoAttribution.href).catch(() => undefined), testID: 'region.attribution' },
        ]}
      />
      {help.sheet}
    </View>
  );
}
