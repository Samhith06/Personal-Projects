import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** The Christmas raffle is over and off the site. Old links (Discord posts, referral links) go to the home page. */
export default function ChristmasPage() {
  redirect('/');
}
