import { SignIn } from "@clerk/react";

export default function SignInPage() {
  return (
    <main className="flex min-h-[calc(100svh-3.5rem)] items-center justify-center px-4 py-10" data-testid="sign-in-page">
      <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp />
    </main>
  );
}
