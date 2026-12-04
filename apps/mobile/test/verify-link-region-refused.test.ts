/// <reference types="node" />
/**
 * BL-2345 (BL-1945, CR-246; FP-6, NS-40-R9, NS-40-R10): the email link screen (src/app/(auth)/sign-in/verify.tsx) keeps
 * `region_refused` when the link's sign-in comes back refused, so the person sees the one refused-region screen and never
 * an error line with Type the code or a new email (both would be a way to try again). Review A of #2297 found that a
 * `setError` edit turning `region_refused` into `unknown` passed every test (survivor A6); this file renders the screen
 * itself and fails on that edit.
 * Mutants this file was written to catch, each made in verify.tsx and shown to fail (PR body): `setError` turning
 * `region_refused` into `unknown`; the early return for the refusal removed; the refusal shown as the error line.
 * The screen runs on the hook stand-in (test/helpers/mini-react.ts); its parts are named stand-ins, and the copy and the
 * messages are the real modules. Fictional family "Asha" only. No entry text.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthErrorKind } from "../src/lib/auth/machine.logic";
import { authErrorMessage } from "../src/lib/auth/messages";

type Outcome = { ok: true } | { ok: false; error: AuthErrorKind };

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  verify: vi.fn(),
  link: { tokenHash: "asha-token-hash", type: "magiclink" } as {
    tokenHash: string;
    type: string;
  } | null,
  /** The real screen needs the phone; the test only asks whether this one was chosen. */
  RegionRefusedScreen: function RegionRefusedScreen() {
    return null;
  },
}));

vi.mock(
  "react",
  async () => (await import("./helpers/mini-react")).reactStandIn,
);
vi.mock("expo-router", () => ({ router: { replace: h.replace } }));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  View: "View",
}));
vi.mock("@/components/onboarding/region-refused-screen", () => ({
  RegionRefusedScreen: h.RegionRefusedScreen,
}));
vi.mock("@/components/ui/button", () => ({ Button: "Button" }));
vi.mock("@/lib/auth/pending", () => ({ takePendingAuthLink: () => h.link }));
vi.mock("@/lib/auth/session-provider", () => ({
  useAuth: () => ({ verifyEmailLink: h.verify }),
}));
vi.mock("@/lib/auth/ui", () => ({
  ErrorLine: "ErrorLine",
  QuietButton: "QuietButton",
  SheetFrame: "SheetFrame",
  SheetTitle: "SheetTitle",
  useCloseSheet: () => () => {},
  useColors: () => ({ accent: "accent" }),
}));

const { default: VerifyLink } =
  await import("../src/app/(auth)/sign-in/verify");
const { renderHook } = await import("./helpers/mini-react");

type El = {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
};

/** Every element in a rendered tree, the root first. */
function walk(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const c of node) walk(c, out);
  else if (
    node &&
    typeof node === "object" &&
    "type" in node &&
    "props" in node
  ) {
    const el = node as El;
    out.push(el);
    for (const v of Object.values(el.props))
      if (v && typeof v === "object") walk(v, out);
  }
  return out;
}

/** Open the link screen with the sign-in answering `outcome`, and let it settle. */
async function openWith(outcome: Outcome): Promise<El> {
  h.verify.mockResolvedValueOnce(outcome);
  const run = renderHook(() => VerifyLink());
  for (let i = 0; i < 5; i++) await Promise.resolve();
  return run.result.current as unknown as El;
}

describe("[BL-2345][BL-1945][NS-40-R10] the email link screen keeps the refusal and shows the refused-region screen", () => {
  beforeEach(() => {
    h.replace.mockReset();
    h.verify.mockReset();
    h.link = { tokenHash: "asha-token-hash", type: "magiclink" };
  });

  it("[BL-2345] a refused link shows the refused-region screen, with no error line and no way to try again", async () => {
    const shown = await openWith({ ok: false, error: "region_refused" });
    expect(h.verify).toHaveBeenCalledTimes(1);
    expect(h.verify).toHaveBeenCalledWith("asha-token-hash", "magiclink");
    expect(shown.type).toBe(h.RegionRefusedScreen); // A6: setError turned region_refused into unknown
    const types = walk(shown).map((e) => e.type);
    expect(types).not.toContain("ErrorLine");
    expect(types).not.toContain("Button");
    expect(types).not.toContain("QuietButton");
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("[BL-2345] the other errors still show their line in the sheet, never the refused-region screen (the screen is not a catch-all)", async () => {
    const cases: [AuthErrorKind, AuthErrorKind][] = [
      ["expired", "expired"],
      ["unknown", "unknown"],
      ["cancelled", "unknown"], // a cancelled link reads as the ordinary error
      ["other_phone", "other_phone"],
    ];
    for (const [returned, line] of cases) {
      const shown = await openWith({ ok: false, error: returned });
      expect(shown.type, returned).toBe("SheetFrame");
      const lines = walk(shown).filter((e) => e.type === "ErrorLine");
      expect(
        lines.map((e) => e.props.message),
        returned,
      ).toEqual([authErrorMessage(line)]);
      expect(
        walk(shown).some((e) => e.type === h.RegionRefusedScreen),
        returned,
      ).toBe(false);
    }
  });

  it("[BL-2345] the refusal is never shown as the error line either: its own message is not on the sheet", async () => {
    const shown = await openWith({ ok: false, error: "region_refused" });
    const messages = walk(shown)
      .filter((e) => e.type === "ErrorLine")
      .map((e) => e.props.message);
    expect(messages).not.toContain(authErrorMessage("region_refused"));
    expect(messages).not.toContain(authErrorMessage("unknown"));
  });
});
