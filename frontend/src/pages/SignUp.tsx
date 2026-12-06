import { SignUp } from "@clerk/react";

export default function SignUpPage() {
  return (
    <main className="flex min-h-[calc(100svh-3.5rem)] items-center justify-center px-4 py-10" data-testid="sign-up-page">
      <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" />
    </main>
  );
}
