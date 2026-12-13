"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@midday/ui/cn";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@midday/ui/form";
import { Input } from "@midday/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@midday/ui/input-otp";
import { Spinner } from "@midday/ui/spinner";
import { SubmitButton } from "@midday/ui/submit-button";
import { useSearchParams } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod/v3";
import { requestOtpAction } from "@/actions/request-otp-action";
import { verifyOtpAction } from "@/actions/verify-otp-action";

const formSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

type Props = {
  className?: string;
};

export function OTPSignIn({ className }: Props) {
  const [isSent, setSent] = useState(false);
  const [email, setEmail] = useState<string>();
  const [otpValue, setOtpValue] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const resendRequestedRef = useRef(false);
  const searchParams = useSearchParams();

  const requestOtp = useAction(requestOtpAction, {
    onSuccess: ({ data }) => {
      const wasResend = resendRequestedRef.current;
      resendRequestedRef.current = false;

      if (data?.ok) {
        setEmail(data.email);
        setOtpValue("");
        setErrorMessage(null);
        setStatusMessage(
          wasResend ? "A new verification code has been sent." : null,
        );
        setSent(true);
      } else {
        setStatusMessage(null);
        setErrorMessage(
          data?.error ??
            "Access denied. This workspace is restricted to the configured owner.",
        );
      }
    },
    onError: () => {
      resendRequestedRef.current = false;
      setStatusMessage(null);
      setErrorMessage("Unable to send verification code. Please try again.");
    },
  });

  const verifyOtp = useAction(verifyOtpAction, {
    onError: ({ error }) => {
      setOtpValue("");
      setStatusMessage(null);
      setErrorMessage(
        error.serverError ?? "Invalid or expired verification code.",
      );
    },
  });

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      email: "",
    },
  });

  function onSubmit({ email: submittedEmail }: z.infer<typeof formSchema>) {
    resendRequestedRef.current = false;
    setErrorMessage(null);
    setStatusMessage(null);
    requestOtp.execute({ email: submittedEmail });
  }

  function handleResend() {
    if (!email || requestOtp.isExecuting || verifyOtp.isExecuting) return;

    resendRequestedRef.current = true;
    setErrorMessage(null);
    setStatusMessage(null);
    requestOtp.execute({ email });
  }

  function handleChangeEmail() {
    resendRequestedRef.current = false;
    setOtpValue("");
    setErrorMessage(null);
    setStatusMessage(null);
    setSent(false);
  }

  function onComplete(token: string) {
    if (!email || verifyOtp.isExecuting) return;

    setErrorMessage(null);
    setStatusMessage(null);
    const returnTo = searchParams.get("return_to");

    verifyOtp.execute({
      token,
      email,
      redirectTo: returnTo ? `/${returnTo.replace(/^\/+/, "")}` : "/",
    });
  }

  if (isSent) {
    return (
      <div className={cn("flex flex-col space-y-4 items-center", className)}>
        <p className="text-sm text-muted-foreground text-center">
          Enter the 6-digit code sent to{" "}
          <span className="text-foreground font-medium">{email}</span>
        </p>

        <div className="h-[62px] w-full flex items-center justify-center">
          {verifyOtp.isExecuting ? (
            <div className="flex items-center justify-center h-full bg-background/95 border border-input w-full">
              <div className="flex items-center space-x-2 bg-background px-4 py-2 rounded-md shadow-xs">
                <Spinner size={16} className="text-primary" />
                <span className="text-sm text-foreground font-medium">
                  Verifying...
                </span>
              </div>
            </div>
          ) : (
            <InputOTP
              maxLength={6}
              autoFocus
              value={otpValue}
              onChange={setOtpValue}
              onComplete={onComplete}
              disabled={verifyOtp.isExecuting}
              render={({ slots }) => (
                <InputOTPGroup>
                  {slots.map((slot, index) => (
                    <InputOTPSlot
                      key={index.toString()}
                      {...slot}
                      className="w-11 h-12 sm:w-[62px] sm:h-[62px]"
                    />
                  ))}
                </InputOTPGroup>
              )}
            />
          )}
        </div>

        {errorMessage && (
          <p role="alert" className="text-xs text-destructive text-center">
            {errorMessage}
          </p>
        )}

        {!errorMessage && statusMessage && (
          <p
            role="status"
            className="text-xs text-muted-foreground text-center"
          >
            {statusMessage}
          </p>
        )}

        <div className="flex flex-col items-center space-y-2">
          <div className="flex space-x-2">
            <span className="text-sm text-muted-foreground">
              Didn&apos;t receive the email?
            </span>
            <button
              onClick={handleResend}
              type="button"
              className="text-sm text-primary underline font-medium disabled:opacity-50"
              disabled={verifyOtp.isExecuting || requestOtp.isExecuting}
            >
              {requestOtp.isExecuting ? "Sending..." : "Resend code"}
            </button>
          </div>
          <button
            onClick={handleChangeEmail}
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground underline transition-colors disabled:opacity-50"
            disabled={verifyOtp.isExecuting || requestOtp.isExecuting}
          >
            Use a different email
          </button>
        </div>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="w-full">
        <div className={cn("flex flex-col space-y-4", className)}>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs text-muted-foreground font-normal">
                  Email
                </FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    autoComplete="email"
                    placeholder="Enter your email address"
                    className="h-10"
                    {...field}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {errorMessage && (
            <p role="alert" className="text-xs text-destructive">
              {errorMessage}
            </p>
          )}

          <SubmitButton
            type="submit"
            className="bg-primary px-6 text-primary-foreground font-medium flex space-x-2 h-10 w-full"
            isSubmitting={requestOtp.isExecuting}
          >
            Continue with email
          </SubmitButton>

          <p className="text-xs text-muted-foreground text-center">
            We&apos;ll email you a 6-digit verification code.
          </p>
        </div>
      </form>
    </Form>
  );
}
