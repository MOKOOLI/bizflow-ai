import { auth } from "@/lib/auth/server";

export default auth.middleware({ loginUrl: "/auth/sign-in" });

export const config = {
  matcher: [
    "/",
    "/onboarding",
    "/customers/:path*",
    "/automations/:path*",
    "/integrations/:path*",
    "/settings/:path*"
  ]
};
