import { useQuery } from "@tanstack/react-query";
import { useUser } from "@clerk/react";
import { apiGet } from "@/lib/api";
import type { MeProfile } from "@/lib/types";

/** The signed-in user's display name (app profile first, then Clerk), email, initials and avatar. */
export function useProfile() {
  const { user, isSignedIn } = useUser();
  const me = useQuery({ queryKey: ["me", "profile"], queryFn: () => apiGet<MeProfile>("/me"), enabled: !!isSignedIn });
  const email = user?.primaryEmailAddress?.emailAddress ?? "";
  const name = me.data?.name || user?.fullName || email.split("@")[0] || "";
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";
  return {
    name,
    firstName: name.split(/\s+/)[0] ?? "",
    email,
    initials,
    imageUrl: user?.hasImage ? user.imageUrl : undefined,
    savedName: me.data?.name ?? null,
  };
}
