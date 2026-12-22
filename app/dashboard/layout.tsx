import { getUser } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { EnhancedSidebar } from "@/components/navigation/EnhancedSidebar";
import { EnhancedBottomNav } from "@/components/navigation/EnhancedBottomNav";
import { DashboardContent } from "@/components/dashboard/DashboardContent";
import { MobileTopBar } from "@/components/navigation/MobileTopBar";

import { DashboardDataProvider } from "@/components/providers/DashboardDataProvider";
import { fetchDashboardData } from "./_data/aggregate";
import { DeviceRegistration } from "./_components/DeviceRegistration";
import { PushAndBadge } from "@/components/dashboard/PushAndBadge";
import { AppWarmup, SwrOwner } from "@/components/dashboard/AppWarmup";
import { SuiteTracker } from "@/components/dashboard/SuiteTracker";
import { DesktopBrowser } from "@/components/desktop/DesktopBrowser";
import { ExitPageButton } from "@/components/safety/ExitPageButton";


export default async function DashboardLayout({
	children,
}: {
	children: React.ReactNode;
}) {
	const user = await getUser();

	if (!user) {
		redirect("/signin");
	}

	// The suite never shows reports, matches or appointments: skip them there (filled in later if needed).
	const path = (await headers()).get("x-ss-path") ?? "";
	const initialData = await fetchDashboardData({ light: path.startsWith("/dashboard/mjengo") });

	// Fallback data if full aggregation fails but we have a base user
	const fallbackData: any = {
		userId: user.id,
		profile: user,
		userType: user.user_type,
		reports: [],
		matchedServices: [],
		supportServices: [],
		appointments: [],
		casesCount: 0,
		unreadChatCount: 0,
		calendarConnected: false,
		preloaded: false,
	};

	return (
		<div className="ss-calm flex min-h-screen bg-serene-neutral-50 dark:bg-neutral-950 overflow-x-hidden">
			{/* A page opened inside a call (?embed=1 in a frame) drops the suite's own chrome. */}
			<script dangerouslySetInnerHTML={{ __html: "try{if(self!==top&&/[?&]embed=1/.test(location.search))document.documentElement.classList.add('ss-embed')}catch(e){}" }} />
			<DashboardDataProvider initialData={initialData || fallbackData}>
				<SwrOwner id={user.id} />
				<AppWarmup />
				{/* Device session tracking */}
				<DeviceRegistration />
				<PushAndBadge />
				<SuiteTracker />
				{/* The built-in browser; renders only inside the desktop app. */}
				<DesktopBrowser />
				{/* Survivors can leave in one tap or Shift x3; providers never need it. */}
				{(user.user_type === "survivor" || (user as any).is_anonymous) && <ExitPageButton always />}
				{/* Desktop Sidebar */}
				<div data-chrome className="contents"><EnhancedSidebar /></div>

				{/* Mobile Top Bar */}
				<div data-chrome className="contents"><MobileTopBar /></div>

				{/* Main Content Area - Handles dynamic margins for sidebar */}
				<DashboardContent>

					<div id="main-content" className="lg:pt-0 lg:pb-0 min-h-screen">
						{children}
					</div>

				</DashboardContent>

				{/* Mobile Bottom Navigation */}
				<div data-chrome className="contents"><EnhancedBottomNav /></div>
			</DashboardDataProvider>
		</div>
	);
}
