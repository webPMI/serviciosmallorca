import { describe, expect, it } from "vitest";
import { buildClaimLoginHref, buildIntentLoginHref, preserveAuthReturnTo } from "../../src/lib/claimNavigation";

describe("buildClaimLoginHref", () => {
  it("returns to the same localized service page and preserves existing query parameters", () => {
    const currentUrl = new URL("https://serviciosmallorca.com/ca/servicios/negocio?ref=profile");

    expect(buildClaimLoginHref(currentUrl, "/ca/login")).toBe(
      "https://serviciosmallorca.com/ca/login?returnTo=%2Fca%2Fservicios%2Fnegocio%3Fref%3Dprofile%26intent%3Dclaim",
    );
  });

  it("supports report and delete intents via buildIntentLoginHref", () => {
    const currentUrl = new URL("https://serviciosmallorca.com/es/servicios/negocio");

    expect(buildIntentLoginHref(currentUrl, "/es/login", "report")).toBe(
      "https://serviciosmallorca.com/es/login?returnTo=%2Fes%2Fservicios%2Fnegocio%3Fintent%3Dreport",
    );
    expect(buildIntentLoginHref(currentUrl, "/es/login", "delete")).toBe(
      "https://serviciosmallorca.com/es/login?returnTo=%2Fes%2Fservicios%2Fnegocio%3Fintent%3Ddelete",
    );
  });
});

describe("preserveAuthReturnTo", () => {
  it("preserves the localized claim destination when moving between auth pages", () => {
    const currentUrl = new URL(
      "https://serviciosmallorca.com/es/login?returnTo=%2Fes%2Fservicios%2Fnegocio%3Fintent%3Dclaim",
    );

    expect(preserveAuthReturnTo("/es/register", currentUrl)).toBe(
      "/es/register?returnTo=%2Fes%2Fservicios%2Fnegocio%3Fintent%3Dclaim",
    );
  });

  it("does not copy an unsafe external return path", () => {
    const currentUrl = new URL("https://serviciosmallorca.com/es/login?returnTo=%2F%2Fevil.example");

    expect(preserveAuthReturnTo("/es/register", currentUrl)).toBe("/es/register");
  });
});
