import { Link, useLocation } from "react-router";
import { AuthLayout } from "@/layouts/AuthLayout";
import { LoginForm, type LoginFormCopy } from "@/components/auth/LoginForm";

/** Пришли по «Подключить компанию»: сначала аккаунт, потом сама заявка. */
const COMPANY_COPY: LoginFormCopy = {
  login: "Войдите, чтобы подключить компанию",
  loginHint: "Сразу после входа откроется заявка",
  signup: "Шаг 1 из 2 — аккаунт",
  signupHint: "Создайте аккаунт, и сразу откроется заявка на компанию",
};

export default function LoginPage() {
  const from = (useLocation().state as { from?: string } | null)?.from ?? "";
  // «Подключить компанию» ведёт на /start, а он без входа возвращает сюда же:
  // раньше страница выглядела прежней, и казалось, что кнопка не работает.
  const company = /^\/start(?:[/?#]|$)/.test(from);
  return (
    <AuthLayout>
      <LoginForm key={company ? "company" : "login"} copy={company ? COMPANY_COPY : undefined} initialMode={company ? "signup" : "login"} />
      <p className="mt-6 text-center text-[12px] text-muted-foreground">
        {company ? null : (
          <>
            Нет компании в Nova?{" "}
            <Link to="/start" className="text-primary underline-offset-2 hover:underline">
              Подключить компанию
            </Link>
            {" · "}
          </>
        )}
        <Link to="/welcome" className="text-primary underline-offset-2 hover:underline">
          О продукте
        </Link>
      </p>
      {company ? null : (
        <p className="mt-1 text-center text-[12px] text-muted-foreground">
          Вы стажёр?{" "}
          <Link to="/intern" className="inline-block py-2 text-primary underline-offset-2 hover:underline [@media(pointer:coarse)]:py-3.5">
            Кабинет стажёра
          </Link>
        </p>
      )}
    </AuthLayout>
  );
}
