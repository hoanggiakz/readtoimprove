import * as React from "react";
import { Header } from "@/components/common/header";
import { Footer } from "@/components/common/footer";
import { SiteAnalytics } from "@/components/analytics/site-analytics";
import { SessionProvider } from "@/components/session/session-provider";
import { ActivityReporter } from "@/components/activity/activity-reporter";

export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SessionProvider>
      <div className="relative flex min-h-screen flex-col">
        <Header />
        <main id="main-content" className="flex-1">
          {children}
        </main>
        <Footer />
        <SiteAnalytics />
        <ActivityReporter />
      </div>
    </SessionProvider>
  );
}
