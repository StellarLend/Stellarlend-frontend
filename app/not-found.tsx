import Link from "next/link";
import messages from "@/messages/en.json";

// Requests outside locale routing have no intl context or locale layout.
export default function NotFound() {
  const t = messages.errors.notFound;

  return (
    <html lang="en">
      <body>
        <main>
          <h1>{t.title}</h1>
          <p>{t.description}</p>
          <Link href="/">{t.goHome}</Link>
        </main>
      </body>
    </html>
  );
}
