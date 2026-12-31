import Link from "next/link";
import { Notice } from "@/shared/components/ui";

export default function NotFound() {
  return (
    <div className="shell">
      <Notice title="There's nothing at this address" action={<Link className="btn" href="/">Go to the home page</Link>}>
        <p>The link may be mistyped, or the page may have moved.</p>
      </Notice>
    </div>
  );
}
