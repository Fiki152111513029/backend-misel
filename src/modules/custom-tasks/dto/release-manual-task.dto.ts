import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * One shelf moved: picked up at `start`, put down at `end`.
 *
 * A pair rather than a free list of legs, because that is the unit the
 * operator thinks in and the unit RCS is sent — each pair becomes one
 * taskOrderDetail row.
 */
export class ManualTaskRouteDto {
  @ApiProperty({ example: '10000244' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  start!: string;

  @ApiProperty({ example: '10000256' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  end!: string;
}

export class ReleaseManualTaskDto {
  /**
   * The shelves to move, in order.
   *
   * Capped at four: the cap is not RCS's, it is the form's — past four
   * pairs nobody can check the summary panel against what they meant, and
   * a mis-ordered route is an AMR crossing the floor for nothing.
   */
  @ApiProperty({ type: [ManualTaskRouteDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => ManualTaskRouteDto)
  routes!: ManualTaskRouteDto[];

  // Which process RCS should run the order under. Asked rather than
  // defaulted: it decides what the AMR actually does at each stop, and
  // guessing it would make the page send something other than what the
  // operator chose.
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  modelCodeProcessId!: string;

  /**
   * Run it on this AMR. Omitted, RCS picks one itself.
   *
   * Our own robot id rather than the device serial RCS wants: the serial
   * is looked up from it here, so a caller cannot name a device that was
   * never registered, or one that has since been retired.
   */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  robotId?: string;
}
