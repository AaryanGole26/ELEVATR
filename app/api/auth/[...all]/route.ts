import { getAuth } from "@/shared/auth-config";

/** Sign-up, sign-in, sessions, email confirmation and password resets. */
const handler = (request: Request) => getAuth().handler(request);

export { handler as GET, handler as POST };
