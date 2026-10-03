import { useEffect } from "react";
import { BUILDER_LOCAL_ONLY } from "../../shared/access";

/**
  Shown in place of the builder when the server answers that it serves the builder only to its own machine. A
  plain page with no way on: there is nothing here this device can do, and checkout links still work.
*/
export function BuilderUnavailable() {
  useEffect(() => { document.title = "NMI Checkout"; }, []);
  return (
    <div className="notice-page">
      <main className="notice-card">
        <h1>Not available on this device</h1>
        <p>{BUILDER_LOCAL_ONLY}</p>
      </main>
    </div>
  );
}
