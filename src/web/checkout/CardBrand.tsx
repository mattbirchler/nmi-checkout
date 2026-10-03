type Props = { brand: string | null | undefined };

const NAMES: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover" };

/** "Visa" for "visa"; "Card" for a brand without a mark. */
export function cardBrandName(brand: string | null | undefined): string {
  return NAMES[(brand ?? "").toLowerCase()] ?? "Card";
}

const WORDMARK = { fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", textAnchor: "middle" } as const;

/** A small card mark, 32 by 22. Decorative: the brand name is always in the text beside it. */
export function CardBrand({ brand }: Props) {
  const key = (brand ?? "").toLowerCase();
  const frame = {
    className: "card-brand", viewBox: "0 0 32 22", width: 32, height: 22,
    "aria-hidden": true, "data-brand": key in NAMES ? key : "generic",
  } as const;
  switch (key) {
    case "visa":
      return (
        <svg {...frame}>
          <rect width="32" height="22" rx="3" fill="#1A1F71" />
          <text {...WORDMARK} x="16" y="14.8" fill="#FFFFFF" fontSize="10" fontWeight="800" fontStyle="italic" letterSpacing="0.2">VISA</text>
        </svg>
      );
    case "mastercard":
      return (
        <svg {...frame}>
          <rect width="32" height="22" rx="3" fill="#1B1B1F" />
          <circle cx="12.5" cy="11" r="6" fill="#EB001B" />
          <circle cx="19.5" cy="11" r="6" fill="#F79E1B" />
          <path fill="#FF5F00" d="M16 6.13a6 6 0 0 1 0 9.74 6 6 0 0 1 0-9.74z" />
        </svg>
      );
    case "amex":
      return (
        <svg {...frame}>
          <rect width="32" height="22" rx="3" fill="#1F72CD" />
          <text {...WORDMARK} x="16" y="13.8" fill="#FFFFFF" fontSize="7.5" fontWeight="800" letterSpacing="0.3">AMEX</text>
        </svg>
      );
    case "discover":
      return (
        <svg {...frame}>
          <rect width="32" height="22" rx="3" fill="#FFFFFF" />
          <path fill="#F58220" d="M32 12v7a3 3 0 0 1-3 3H9c10-1.500 18-5 23-10z" />
          <rect x="0.5" y="0.5" width="31" height="21" rx="2.5" fill="none" stroke="#D9DEE5" />
          <text {...WORDMARK} x="16" y="11.5" fill="#111418" fontSize="5.4" fontWeight="800" letterSpacing="0.1">DISCOVER</text>
        </svg>
      );
    default:
      return (
        <svg {...frame}>
          <rect x="0.75" y="0.75" width="30.5" height="20.5" rx="2.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M1 7.5h30" stroke="currentColor" strokeWidth="2.5" />
          <path d="M5 14.5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}
