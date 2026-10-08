import { useId } from "react";
import { formatMoney } from "../../shared/amount";
import type { Charge } from "../../shared/portal";
import { formatDay } from "./format";

const STATUS: Record<Charge["status"], string> = { paid: "Paid", declined: "Declined", refunded: "Refunded" };

export function HistorySection({ history }: { history: Charge[] | null }) {
  const ids = useId();
  return (
    <section className="checkout-section manage-section" aria-labelledby={`${ids}-title`}>
      <h2 className="section-title" id={`${ids}-title`}>Billing history</h2>
      {history === null ? <p className="manage-detail">Your payments could not be loaded right now.</p>
        : history.length === 0 ? <p className="manage-detail">No payments to show yet</p>
        : (
          <ul className="manage-history">
            {history.map((c) => (
              <li className="manage-history-row" key={c.id}>
                <span>{formatDay(c.date)}</span>
                <span className="manage-figure">{formatMoney(c.amount)}</span>
                <span className="manage-status" data-status={c.status}>{STATUS[c.status]}</span>
                {c.receiptUrl ? <a className="manage-link" href={c.receiptUrl}>Receipt</a> : <span />}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
