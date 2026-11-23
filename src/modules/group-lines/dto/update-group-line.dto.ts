import { PartialType } from '@nestjs/swagger';
import { CreateGroupLineDto } from './create-group-line.dto';

export class UpdateGroupLineDto extends PartialType(CreateGroupLineDto) {}
