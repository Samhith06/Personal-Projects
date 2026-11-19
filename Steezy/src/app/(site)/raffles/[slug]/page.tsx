import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/server/auth/session';
import { getRaffle, getRaffleBySlug } from '@/server/services/raffles';
import { loadRaffleView, RaffleDetails, RaffleHero } from '@/components/raffle/RaffleView';

export const metadata: Metadata = { title: 'Raffle' };
export const dynamic = 'force-dynamic';

/** One raffle by its page address (or id). The Christmas raffle lives at /christmas. */
export default async function RafflePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ referral?: string; referralError?: string }>;
}) {
  const { slug } = await params;
  const raffle = /^[0-9a-f-]{36}$/i.test(slug) ? await getRaffle(slug) : await getRaffleBySlug(slug);
  if (!raffle || raffle.status === 'draft') notFound();
  if (raffle.slug === 'christmas') redirect('/christmas');
  const [user, notice] = await Promise.all([getCurrentUser(), searchParams]);
  const data = await loadRaffleView(raffle, user?.id ?? null);
  const path = `/raffles/${raffle.slug ?? raffle.id}`;
  return (
    <div className="container page">
      <RaffleHero data={data} />
      <RaffleDetails data={data} path={path} notice={notice} />
    </div>
  );
}
