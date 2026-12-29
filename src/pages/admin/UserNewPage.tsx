import { UserPlus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { UserEditorDialog } from "@/components/admin/users/UserEditorDialog";

const createTarget = { mode: "create" } as const;

const UserNewPage = () => {
  const nav = useNavigate();
  return (
    <PageShell>
      <PageHeader icon={UserPlus} title="New User" subtitle="Create a new staff account" />
      <UserEditorDialog
        open
        onOpenChange={(o) => !o && nav("/admin")}
        target={createTarget}
      />
    </PageShell>
  );
};

export default UserNewPage;
