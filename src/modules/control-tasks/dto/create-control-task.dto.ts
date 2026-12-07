import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateControlTaskDto {
  @ApiProperty({ example: 'A', maxLength: 20 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;

  @ApiProperty({ example: 'Supply Line 3 — Pallet', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  // Free text and optional. Tasks sharing a value are listed together in
  // Custom Task under that heading.
  @ApiPropertyOptional({ example: 'WRL23L', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  groupName?: string;

  // Validated rather than taken as free text: the value is interpolated
  // straight into a style attribute on the button, so it has to be a plain
  // hex colour and nothing else.
  @ApiPropertyOptional({ example: '#01ADEF' })
  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'colorCode must be a #RRGGBB hex colour' })
  colorCode?: string;

  // Colours the group heading rather than this task's own button. Same
  // validation and the same reason for it — it reaches a style attribute.
  @ApiPropertyOptional({ example: '#F97316' })
  @IsOptional()
  @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'groupColor must be a #RRGGBB hex colour' })
  groupColor?: string;

  // Switched on per task but read per group, exactly like groupColor —
  // there is no group row to hang it off, so any single member turning it
  // on shows the four buttons for the whole group.
  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'Show the four line-status buttons (Running LH/RH, Ganti LH/RH) at the foot of this task group in Custom Task',
  })
  @IsOptional()
  @IsBoolean()
  lineStatusEnabled?: boolean;

  // What those four buttons say for this group. Read per group like the
  // flag above, so filling them in on any one member renames the buttons
  // for the whole group.
  //
  // Left out or sent empty, the group keeps using the App Settings
  // wording — that is what makes this safe to add to every existing task
  // at once. 60 characters because the button is one line on a phone; the
  // page shrinks the text to fit, but past that it stops being readable.
  @ApiPropertyOptional({
    example: 'SAAT INI RUNNING CHA',
    description:
      'What the first running button says for this group; omit to use the App Settings wording',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lineLabelRunningLh?: string;

  @ApiPropertyOptional({ example: 'SAAT INI RUNNING TOW' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lineLabelRunningRh?: string;

  @ApiPropertyOptional({ example: 'REQUEST GANTI CHA' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lineLabelChangeLh?: string;

  @ApiPropertyOptional({ example: 'REQUEST GANTI TOW' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  lineLabelChangeRh?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  modelCodeProcessId!: string;

  // Ordered, and duplicates are intentional — a route may revisit a code it
  // has already been to (L3CPA,FGA,EPA,L3CPA). There is no upper bound on
  // how many legs an operator can chain.
  @ApiProperty({ type: [String], example: ['L3CPA', 'FGA', 'EPA', 'L3CPA'] })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  route!: string[];

  // Who may dispatch this from Custom Task. Optional and may be empty: a
  // task with nobody assigned is still reachable by scanning its QR label,
  // it just does not appear in anyone's picker.
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  userIds?: string[];

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
