import { ApiProperty } from '@nestjs/swagger';

export class GroupLineEntity {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '#22C55E' })
  color!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'Locations currently assigned to this group.' })
  locationCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({ nullable: true })
  deletedAt!: Date | null;
}
