import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Art } from '@/components/art'
import { getUser } from '@/lib/auth/session'
import { LoginForm } from './login-form'

export const metadata: Metadata = {
  title: 'Masuk',
}
/* Blocks on runtime data by design; the why lives in src/app/page.tsx above `instant`. */
export const instant = false

export default async function LoginPage() {
  if (await getUser()) redirect('/')

  return (
    <main id="main" className="grid min-h-dvh place-items-center px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <Art name="masuk" className="mb-6 h-20" />
          <p className="block text-sm font-medium text-ink-faint">FiFoFun</p>
          {/* A large title, the same role the shell gives every other screen.
              This is the first thing anyone sees, and it was a rung smaller
              than the headings inside the application. */}
          <h1 className="mt-2 text-xl font-medium text-ink">
            Masuk ke catatan keuanganmu
          </h1>
        </div>

        <LoginForm />

        {/* Reachable before signing up, not after. Someone should be able to
            read what happens to their data before handing any of it over. */}
        <p className="mt-8 border-t border-line pt-4 text-xs text-ink-faint">
          Dengan membuat akun kamu menyetujui{' '}
          <Link href="/legal/ketentuan?dari=%2Flogin" className="underline underline-offset-2 hover:text-ink">
            Ketentuan Penggunaan
          </Link>{' '}
          dan{' '}
          <Link href="/legal/privasi?dari=%2Flogin" className="underline underline-offset-2 hover:text-ink">
            Kebijakan Privasi
          </Link>
          . Aplikasi ini tidak pernah meminta kredensial internet banking, PIN, atau OTP.
        </p>
      </div>
    </main>
  )
}
