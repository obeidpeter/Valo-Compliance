import { CHECKER_START, signUpFor } from "@/lib/start";

/** Each action saves the answers in this tab before the guarded move to the account page. */
export function CheckerAccountActions({
  onContinue,
  suffix,
}: {
  onContinue: (destination: string) => void;
  suffix: "keep-answers" | "business-name";
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => onContinue(signUpFor(CHECKER_START))}
        data-testid={`link-signup-${suffix}`}
      >
        Create account and keep these answers
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onContinue(`/sign-in?start=${CHECKER_START}`)}
        data-testid={`link-signin-${suffix}`}
      >
        Sign in and keep these answers
      </button>
    </div>
  );
}
