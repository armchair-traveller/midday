"use client";

export function LoginVideoBackground() {
  return (
    <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden m-2 bg-muted">
      <img
        src="/assets/bg-login.jpg"
        alt=""
        className="w-full h-full object-cover dark:hidden"
        aria-hidden="true"
      />
      <img
        src="/assets/bg-login-dark.jpg"
        alt=""
        className="hidden w-full h-full object-cover dark:block"
        aria-hidden="true"
      />

      {/* Subtle overlay */}
      <div className="absolute inset-0 bg-black/15 dark:bg-black/30" />
    </div>
  );
}
