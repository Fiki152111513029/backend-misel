import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsHexColor,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateGroupLineDto {
  @ApiProperty({ example: 'WRL3', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    example: '#22C55E',
    description:
      'Fill colour for the block drawn on the Factory Map, as a CSS hex.',
  })
  @IsOptional()
  // Validated rather than free text: this string goes straight into an SVG
  // fill, and anything that is not a colour would silently render nothing.
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
