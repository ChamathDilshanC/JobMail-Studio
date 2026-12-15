import { withJobUser, badRequest } from '@/lib/jobs/api';
import { jobCollections } from '@/lib/jobs/collections';
import { LINK_OUT_SITES, linkOutSwitchId } from '@/lib/jobs/linkOuts';
import { JOB_SOURCES, loadSwitches, sourcesForRegion } from '@/lib/jobs/sources';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const linkOutSwitches = LINK_OUT_SITES.map(site => ({
  id: linkOutSwitchId(site.id),
  enabledByDefault: true,
}));

/** The sources searched for a region, and the sites offered as links. */
export const GET = (request: NextRequest) =>
  withJobUser(request, async (_user, db) => {
    const region = request.nextUrl.searchParams.get('region') ?? 'LK';
    if (region !== 'LK' && region !== 'GLOBAL') return badRequest('Choose a valid region.');
    const switches = await loadSwitches(jobCollections(db).sources, [
      ...JOB_SOURCES,
      ...linkOutSwitches,
    ]);
    return NextResponse.json({
      integrated: sourcesForRegion(region)
        .filter(source => switches.get(source.id))
        .map(({ id, label, homepage }) => ({ id, label, homepage })),
      linkOuts: LINK_OUT_SITES.filter(
        site => site.regions.includes(region) && switches.get(linkOutSwitchId(site.id))
      ).map(site => site.id),
    });
  });
