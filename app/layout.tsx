import type { Metadata } from "next";
import "./globals.css";
import "./readability.css";
import "./simplify.css";
import "./learning.css";
import "./didapt.css";
import "./personal.css";
import "./personal-workspace.css";
import "./research.css";
import "katex/dist/katex.min.css";
export const metadata: Metadata = {
  title: "SkillMap.ai · Ваш план обучения",
  description: "Курсы по вашей цели, проверка знаний и личный ИИ-наставник.",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
