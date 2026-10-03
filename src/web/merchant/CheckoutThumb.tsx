import type { CSSProperties } from "react";
import { computeTotals, formatMoney } from "../../shared/amount";
import type { Charge, CheckoutConfig } from "../../shared/config";
import { themeVars } from "../checkout/theme";
import { useGoogleFont } from "../checkout/useGoogleFont";

const PER = { week: "wk", month: "mo", year: "yr" } as const;

/** The amount a customer would see first, short enough for a miniature. */
function headlineAmount(charge: Charge): { amount: string; per?: string } {
  const short = (cents: number) => formatMoney(cents).replace(/\.00$/, "");
  switch (charge.type) {
    case "fixed": return { amount: short(charge.amount) };
    case "items": return { amount: short(computeTotals(charge).total) };
    case "custom": return { amount: short(charge.presets[0] ?? charge.minimum) };
    case "subscription": return { amount: short(charge.amount), per: PER[charge.interval] };
  }
}

/**
 * A miniature of a checkout drawn from its own configuration: the brand color as the field, the merchant's
 * mark and headline in the checkout's font, and a small sheet that follows its layout, theme and corners.
 * It is decoration. The card or choice it sits in carries the name.
 */
export function CheckoutThumb({ config }: { config: CheckoutConfig }) {
  const { branding, content, charge } = config;
  useGoogleFont(branding.font);

  const vars = themeVars(branding);
  const title = content.headline || config.name;
  const initial = Array.from(title.trim())[0]?.toUpperCase() ?? "";
  const { amount, per } = headlineAmount(charge);
  const style = {
    "--brand": vars["--brand"], "--on-brand": vars["--on-brand"], "--thumb-font": vars["--font"],
  } as CSSProperties;

  const price = (
    <span className="thumb-amount">{amount}{per ? <span className="thumb-per">/{per}</span> : null}</span>
  );

  return (
    <div
      className="thumb" aria-hidden="true" style={style}
      data-theme={branding.theme} data-layout={branding.layout} data-corners={branding.corners}
    >
      <div className="thumb-id">
        <span className="thumb-mark" data-logo={branding.logo ? "" : undefined}>
          {branding.logo ? <img src={branding.logo} alt="" /> : initial}
        </span>
        <span className="thumb-title">{title}</span>
      </div>
      <div className="thumb-sheet">
        {branding.layout === "split" ? <div className="thumb-aside"><span className="thumb-rule" />{price}</div> : null}
        <div className="thumb-main">
          {branding.layout === "split" ? null : price}
          <span className="thumb-field" />
          <span className="thumb-field" />
          <span className="thumb-button" />
        </div>
      </div>
    </div>
  );
}
