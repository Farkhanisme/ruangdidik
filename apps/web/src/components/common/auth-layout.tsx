export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <main className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,440px)_1fr]">
      {/* Gradien hanya di panel brand; permukaan data tetap solid. */}
      <section className="auth-brand-surface relative hidden overflow-hidden bg-sidebar p-10 text-sidebar-fg lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <img
            src="/logo-ruang-didik-v4.svg"
            alt=""
            width={40}
            height={40}
            className="size-10 rounded-xl bg-sidebar-chip p-1"
          />
          <span className="text-lg font-bold tracking-tight">Ruang Didik</span>
        </div>
        <div className="grid gap-4">
          <p className="max-w-sm text-3xl leading-tight font-bold tracking-tight">
            Satu tempat untuk data akademik, ujian, dan keuangan sekolah.
          </p>
          <p className="max-w-sm text-sm text-sidebar-muted">
            Masuk dengan akun yang diberikan administrator sekolah.
          </p>
        </div>
        <p className="text-xs text-sidebar-muted">SIMOS · Manajemen sekolah</p>
      </section>

      <section className="flex min-h-screen items-center justify-center bg-background p-5 md:p-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <img
              src="/logo-ruang-didik-v4.svg"
              alt=""
              width={36}
              height={36}
              className="size-9 rounded-lg"
            />
            <strong className="text-base font-bold tracking-tight">Ruang Didik</strong>
          </div>
          <div className="mb-6 grid gap-1.5">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
