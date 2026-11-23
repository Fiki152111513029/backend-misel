import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { CreateGroupLineDto } from '../dto/create-group-line.dto';
import { GroupLineQueryDto } from '../dto/group-line-query.dto';
import { UpdateGroupLineDto } from '../dto/update-group-line.dto';
import { CreateGroupLineUseCase } from '../use-cases/create-group-line.use-case';
import { DeleteGroupLineUseCase } from '../use-cases/delete-group-line.use-case';
import { GetGroupLineUseCase } from '../use-cases/get-group-line.use-case';
import { GetGroupLinesUseCase } from '../use-cases/get-group-lines.use-case';
import { UpdateGroupLineUseCase } from '../use-cases/update-group-line.use-case';

@ApiTags('Group Lines')
@ApiBearerAuth('access-token')
@Controller('group-lines')
export class GroupLineController {
  constructor(
    private readonly createGroupLineUseCase: CreateGroupLineUseCase,
    private readonly getGroupLinesUseCase: GetGroupLinesUseCase,
    private readonly getGroupLineUseCase: GetGroupLineUseCase,
    private readonly updateGroupLineUseCase: UpdateGroupLineUseCase,
    private readonly deleteGroupLineUseCase: DeleteGroupLineUseCase,
  ) {}

  @Post()
  @Permissions('group-line.create')
  @ApiOperation({ summary: 'Create a new group line' })
  async create(@Body() dto: CreateGroupLineDto) {
    const data = await this.createGroupLineUseCase.execute(dto);
    return { success: true, message: 'Group Line created successfully', data };
  }

  @Get()
  @Permissions('group-line.read')
  @ApiOperation({
    summary: 'List group lines (pagination, search by name, sorting)',
  })
  async findAll(@Query() query: GroupLineQueryDto) {
    const data = await this.getGroupLinesUseCase.execute(query);
    return { success: true, message: 'Group Lines retrieved successfully', data };
  }

  @Get(':id')
  @Permissions('group-line.read')
  @ApiOperation({ summary: 'Get a group line by id' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.getGroupLineUseCase.execute(id);
    return { success: true, message: 'Group Line retrieved successfully', data };
  }

  @Put(':id')
  @Permissions('group-line.update')
  @ApiOperation({ summary: 'Update a group line' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupLineDto,
  ) {
    const data = await this.updateGroupLineUseCase.execute(id, dto);
    return { success: true, message: 'Group Line updated successfully', data };
  }

  @Delete(':id')
  @Permissions('group-line.delete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Soft delete a group line. Any locations still in it are released rather than deleted.',
  })
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.deleteGroupLineUseCase.execute(id);
    return {
      success: true,
      message:
        data.releasedLocations > 0
          ? `Group Line deleted — ${data.releasedLocations} location(s) are no longer grouped`
          : 'Group Line deleted successfully',
      data,
    };
  }
}
