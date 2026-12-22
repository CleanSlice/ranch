import { ApiProperty } from '@nestjs/swagger';
import {
  GITHUB_CLICK_PLACES,
  GROWTH_CHANNELS,
  GROWTH_SOURCES,
  type GrowthChannel,
  type GrowthSource,
} from '../domain/growth.types';
import type {
  IFigure,
  IGrowthPage,
  IGrowthSourceState,
  IGrowthTrackerRow,
} from '../domain/growthPage';
import type { WeekStatus } from '../domain/weeks';

// The answer of `GET /growth` (RANCH-89, contracts/api.md). The admin
// console's types are generated from these classes. `null` everywhere means
// "not collected or not connected", never zero.

const Num = (description?: string) =>
  ApiProperty({ type: Number, description });
const NullNum = (description?: string) =>
  ApiProperty({ type: Number, nullable: true, description });
const Str = (description?: string, example?: string) =>
  ApiProperty({ type: String, description, example });
const NullStr = (description?: string) =>
  ApiProperty({ type: String, nullable: true, description });
const NullTime = (description?: string) =>
  ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description,
  });

export class GrowthHeaderDto {
  @NullStr('The repository collected, owner/name.') repo!: string | null;
  @NullStr("The public site's host.") siteHost!: string | null;
}

export class GrowthGoalViewDto {
  @Str('First day counted.', '2026-12-01') startDate!: string;
  @Str('Last day of the goal.', '2027-02-28') endDate!: string;
  @Num('New stars to reach.') target!: number;
  @Str('IANA name; weeks and today follow it.', 'Europe/Kyiv')
  timeZone!: string;
  @Str("Today in the goal's zone.") today!: string;
  @Num('Days from today to the end; the end day is not counted.')
  daysLeft!: number;
  @Num('Weeks in the goal, Monday to Sunday.') weeks!: number;
}

export class GrowthHeadlineDto {
  @Num('Stars gained since the start date.') newStars!: number;
  @Num('Stars before the start date.') starsBefore!: number;
  @Num('All stars today.') totalStars!: number;
  @Num("The current week's cumulative plan.") planToDate!: number;
  @Num('New stars minus the plan to date; negative is behind.') gap!: number;
  @NullNum(
    'Stars a week needed to reach the target; null once it is reached or over.',
  )
  neededPerWeek!: number | null;
}

export class GrowthThisWeekDto {
  @Str('Week label.', 'W4') week!: string;
  @Num('Day of the week, 1 Monday … 7 Sunday.') day!: number;
  @Num('Stars gained this week so far.') stars!: number;
  @Num("This week's own plan: its cumulative plan minus last week's.")
  plan!: number;
  @Num('Stars minus plan.') diff!: number;
}

export class GrowthGithubDto {
  @NullNum('Sum of daily unique visitors GitHub reports over the period.')
  uniques!: number | null;
  @NullStr('First day the sum covers, YYYY-MM-DD; null when it covers none.')
  since!: string | null;
  @NullStr('Last day the sum covers, YYYY-MM-DD; null when it covers none.')
  through!: string | null;
  @NullNum('New stars of the covered days divided by visitors, a fraction.')
  conversion!: number | null;
  @NullNum("Last week's conversion.") lastWeekConversion!: number | null;
}

export class GrowthFigureDto implements IFigure {
  @NullNum('Over the selected period.') value!: number | null;
  @NullNum('Over last week, Monday to Sunday.') lastWeek!: number | null;
}

export class GrowthFiguresDto {
  @ApiProperty({ type: GrowthFigureDto }) siteVisitors!: GrowthFigureDto;
  @ApiProperty({ type: GrowthFigureDto }) githubClicks!: GrowthFigureDto;
  @ApiProperty({ type: GrowthFigureDto }) npmDownloads!: GrowthFigureDto;
  @ApiProperty({ type: GrowthFigureDto }) installCopied!: GrowthFigureDto;
  @ApiProperty({ type: GrowthFigureDto }) demoQuestions!: GrowthFigureDto;
}

export class GrowthStarsWeekDto {
  @Str('Week label.', 'W1') week!: string;
  @Str("The week's Monday.") monday!: string;
  @Num('Cumulative plan; a week without one carries the last.') plan!: number;
  @NullNum(
    "Cumulative new stars by the week's end, or by today; null before it starts.",
  )
  actual!: number | null;
}

export class GrowthActivityDto {
  @Str() id!: string;
  @Str('Calendar date.', '2026-12-21') date!: string;
  @ApiProperty({ enum: GROWTH_CHANNELS, enumName: 'GrowthChannel' })
  channel!: GrowthChannel;
  @NullStr('An http(s) address.') link!: string | null;
  @Str() note!: string;
}

export class GrowthActivityViewDto extends GrowthActivityDto {
  @ApiProperty({
    type: Boolean,
    description: 'Dated after today in the goal zone.',
  })
  planned!: boolean;
}

export class GrowthDayDto {
  @Str('UTC date.') date!: string;
  @NullNum('Unique visitors GitHub reports that day.') uniques!: number | null;
  @NullNum('New stars that day.') stars!: number | null;
}

export class GrowthClicksDto {
  @Num() hero!: number;
  @Num() header!: number;
  @Num() closing!: number;
  @Num() footer!: number;
  @Num() menu!: number;
}

export class GrowthFunnelDto {
  @NullNum() visitors!: number | null;
  @ApiProperty({
    type: GrowthClicksDto,
    nullable: true,
    description: `Clicks on a GitHub link by place: ${GITHUB_CLICK_PLACES.join(', ')}.`,
  })
  clicks!: GrowthClicksDto | null;
  @Num('New stars from all sources in the period.') newStars!: number;
  @NullNum() videoOpened!: number | null;
  @NullNum() videoFinished!: number | null;
  @NullNum() demoQuestions!: number | null;
  @NullNum() installCopied!: number | null;
}

export class GrowthReferrerDto {
  @Str() name!: string;
  @Num() uniques!: number;
}

export class GrowthReferrersDto {
  @NullStr('UTC date GitHub answered the last 14 days on.') asOf!:
    | string
    | null;
  @ApiProperty({ type: [GrowthReferrerDto] }) rows!: GrowthReferrerDto[];
}

export class GrowthSiteSourceDto {
  @Str() name!: string;
  @Num() visitors!: number;
}

export class GrowthTrackerRowDto implements IGrowthTrackerRow {
  @Str('Week label.', 'W4') week!: string;
  @Str() monday!: string;
  @Str() sunday!: string;
  @NullNum("The week's own cumulative plan; null when none was entered.")
  plan!: number | null;
  @NullNum() actual!: number | null;
  @NullNum('Stars gained in the week.') gained!: number | null;
  @ApiProperty({
    enum: ['on_track', 'behind', 'in_progress'],
    enumName: 'GrowthWeekStatus',
    nullable: true,
  })
  status!: WeekStatus | null;
  @NullNum() ghUniques!: number | null;
  @NullNum('A fraction.') conversion!: number | null;
  @NullNum() siteVisitors!: number | null;
  @NullNum() clicks!: number | null;
  @NullStr() topSource!: string | null;
  @NullNum() npm!: number | null;
  @NullStr() note!: string | null;
}

export class GrowthSourceStateDto implements IGrowthSourceState {
  @ApiProperty({ enum: GROWTH_SOURCES, enumName: 'GrowthSource' })
  source!: GrowthSource;
  @ApiProperty({ type: Boolean }) connected!: boolean;
  @NullTime('End of the last successful collection.') lastOkAt!: Date | null;
  @ApiProperty({ type: Boolean, description: 'The last collection failed.' })
  failed!: boolean;
  @NullStr('Why, in plain words.') error!: string | null;
  @NullTime('When a rate limit lifts.') retryAt!: Date | null;
}

export class GrowthPageDto implements IGrowthPage {
  @ApiProperty({ type: GrowthHeaderDto }) header!: GrowthHeaderDto;
  @ApiProperty({
    type: GrowthGoalViewDto,
    nullable: true,
    description: 'Null: no goal yet.',
  })
  goal!: GrowthGoalViewDto | null;
  @ApiProperty({ type: GrowthHeadlineDto, nullable: true })
  headline!: GrowthHeadlineDto | null;
  @ApiProperty({
    type: GrowthThisWeekDto,
    nullable: true,
    description: 'Null outside the goal.',
  })
  thisWeek!: GrowthThisWeekDto | null;
  @ApiProperty({ type: GrowthGithubDto, nullable: true })
  github!: GrowthGithubDto | null;
  @ApiProperty({ type: GrowthFiguresDto, nullable: true })
  figures!: GrowthFiguresDto | null;
  @ApiProperty({ type: [GrowthStarsWeekDto] }) stars!: GrowthStarsWeekDto[];
  @ApiProperty({ type: [GrowthActivityViewDto] })
  activities!: GrowthActivityViewDto[];
  @ApiProperty({
    type: [GrowthDayDto],
    description: 'The last 14 UTC days, oldest first.',
  })
  days!: GrowthDayDto[];
  @ApiProperty({ type: GrowthFunnelDto, nullable: true })
  funnel!: GrowthFunnelDto | null;
  @ApiProperty({ type: GrowthReferrersDto })
  githubReferrers!: GrowthReferrersDto;
  @ApiProperty({ type: [GrowthSiteSourceDto] })
  siteSources!: GrowthSiteSourceDto[];
  @ApiProperty({ type: [GrowthTrackerRowDto] }) tracker!: GrowthTrackerRowDto[];
  @ApiProperty({ type: [GrowthSourceStateDto] })
  sources!: GrowthSourceStateDto[];
  @NullTime('Next scheduled collection; null when nothing is connected.')
  nextRunAt!: Date | null;
  @ApiProperty({ type: Boolean, description: 'A collection is running.' })
  collecting!: boolean;
}
