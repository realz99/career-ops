import { ConfigForm } from "@/components/config-form";
import { FontSettings } from "@/components/font-settings";
import { RoleLibrarySettings } from "@/components/role-library-settings";

export default function ConfigPage() {
  return (
    <>
      <ConfigForm />
      <FontSettings />
      <RoleLibrarySettings />
    </>
  );
}
