import { useAuth } from "@/lib/auth-context";
import { useCasino } from "@/lib/casino-context";
import { ArushaHikvisionClosedRegistration } from "@/components/admin/ArushaHikvisionClosedRegistration";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings, Shield } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import CasinoSettingsPage, { InactiveSettings } from "@/pages/admin/CasinoSettingsPage";
import BrandingPage from "@/pages/admin/BrandingPage";
import UsersAndRolesPage from "@/pages/admin/UsersAndRolesPage";
import { CasinoManagement } from "@/components/admin/CasinoManagement";
import { ResyncDataCard } from "@/components/admin/ResyncDataCard";
import { Link } from "react-router-dom";

const Admin = () => {
  const { activeCasinoId, activeCasino } = useCasino();
  const { roles } = useAuth();
  const isSuperAdmin = roles.includes("super_admin");
  const isFinanceManager = roles.includes("finance_manager");

  if (!isSuperAdmin && !isFinanceManager) {
    return (
      <div className="text-center py-16">
        <Shield className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
        <h2 className="text-lg font-semibold text-foreground">Access Restricted</h2>
        <p className="text-sm text-muted-foreground mt-1">Admin panel is restricted to administrators.</p>
      </div>
    );
  }

  const canManage = isSuperAdmin || roles.includes("manager");
  const sections = [
    { name: "Settings", content: <CasinoSettingsPage /> },
    ...(canManage ? [{ name: "Users", content: <UsersAndRolesPage /> }] : []),
    ...(isSuperAdmin ? [{ name: "Casinos", content: <CasinoManagement /> }] : []),
    { name: "Branding", content: <BrandingPage /> },
    { name: "Diagnostics", content: <div className="space-y-3 max-w-2xl">
      <ResyncDataCard />
      {canManage && <Link className="inline-block underline text-sm" to="/admin/sync-queue">Pending operations on this device</Link>}
      <ArushaHikvisionClosedRegistration />
    </div> },
    ...(isSuperAdmin ? [{ name: "Inactive", content: <InactiveSettings /> }] : []),
  ];
  return (
    <div className="min-w-0">
      <PageHeader icon={Settings} title="Admin" subtitle={activeCasino?.name ?? "Administration"} date />
      <Tabs key={activeCasinoId ?? "summary"} defaultValue="Settings" className="space-y-3">
        <div className="overflow-x-auto">
          <TabsList className="w-max h-10">
            {sections.map(({name}) => <TabsTrigger className="h-8 px-3" key={name} value={name}>{name}</TabsTrigger>)}
          </TabsList>
        </div>
        {sections.map(({name,content}) => <TabsContent key={name} value={name}>{content}</TabsContent>)}
      </Tabs>
    </div>
  );
};
export default Admin;
