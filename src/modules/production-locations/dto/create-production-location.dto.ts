import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateProductionLocationDto {
  @ApiProperty({ example: 'Production Location 1', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'IRP-PRL-001', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  iRaypleLocationCode!: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Group Line id — groups this location with others into one labelled block on the Factory Map. null takes it out of its group.',
    nullable: true,
  })
  // @IsOptional() skips both undefined and null, which is what is wanted:
  // undefined on a PATCH means "leave the group alone", null means "take
  // it out of its group". Typed to match, since null is the only way the
  // form can ungroup a location.
  @IsOptional()
  @IsUUID()
  groupLineId?: string | null;
}
