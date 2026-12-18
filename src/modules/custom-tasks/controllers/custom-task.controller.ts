import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import type { AuthRequestUser } from '../../auth/types/auth-request-user.type';
import { CustomTaskRunQueryDto } from '../dto/custom-task-run-query.dto';
import { ReleaseCustomTaskDto } from '../dto/release-custom-task.dto';
import { ReleaseManualTaskDto } from '../dto/release-manual-task.dto';
import { CancelCustomTaskRunUseCase } from '../use-cases/cancel-custom-task-run.use-case';
import { GetCustomTaskRunsUseCase } from '../use-cases/get-custom-task-runs.use-case';
import { GetMyControlTasksUseCase } from '../use-cases/get-my-control-tasks.use-case';
import { LookupCustomTaskUseCase } from '../use-cases/lookup-custom-task.use-case';
import { GetActiveManualTasksUseCase } from '../use-cases/get-active-manual-tasks.use-case';
import { GetManualTaskOptionsUseCase } from '../use-cases/get-manual-task-options.use-case';
import { ReleaseCustomTaskUseCase } from '../use-cases/release-custom-task.use-case';
import { ReleaseManualTaskUseCase } from '../use-cases/release-manual-task.use-case';

@ApiTags('Custom Tasks')
@ApiBearerAuth('access-token')
@Controller('custom-tasks')
export class CustomTaskController {
  constructor(
    private readonly lookupCustomTaskUseCase: LookupCustomTaskUseCase,
    private readonly getMyControlTasksUseCase: GetMyControlTasksUseCase,
    private readonly releaseCustomTaskUseCase: ReleaseCustomTaskUseCase,
    private readonly getCustomTaskRunsUseCase: GetCustomTaskRunsUseCase,
    private readonly cancelCustomTaskRunUseCase: CancelCustomTaskRunUseCase,
    private readonly getManualTaskOptionsUseCase: GetManualTaskOptionsUseCase,
    private readonly releaseManualTaskUseCase: ReleaseManualTaskUseCase,
    private readonly getActiveManualTasksUseCase: GetActiveManualTasksUseCase,
  ) {}

  @Get('manual/active')
  @Permissions('manual-task.read')
  @ApiOperation({
    summary:
      'Manual Tasks still on the floor, newest first — the table under the Manual Task form',
  })
  async manualActive() {
    const data = await this.getActiveManualTasksUseCase.execute();
    return {
      success: true,
      message: 'Active Manual Tasks retrieved successfully',
      data,
    };
  }

  @Get('manual/runs')
  @Permissions('manual-task.read')
  @ApiOperation({
    summary:
      'History of Manual Tasks sent to RCS, newest first, with their live status (page, limit, search, status, date, sortBy, sortOrder) — the All Tasks > Task Manual page',
  })
  async manualRuns(@Query() query: CustomTaskRunQueryDto) {
    // 'manual' is fixed here rather than taken from the query: this route
    // is behind manual-task.read, and letting the caller widen it would
    // hand out the registered runs that custom-task.read guards.
    const data = await this.getCustomTaskRunsUseCase.execute(query, 'manual');
    return {
      success: true,
      message: 'Manual Task runs retrieved successfully',
      data,
    };
  }

  // Every manual route is literal and sits above @Get('lookup/:code')
  // below for the same reason 'mine' does — otherwise Nest reads
  // "manual" as a scanned code.
  @Get('manual/options')
  @Permissions('manual-task.read')
  @ApiOperation({
    summary:
      'The legs and processes a Manual Task can be built from — the Manual Task form',
  })
  async manualOptions() {
    const data = await this.getManualTaskOptionsUseCase.execute();
    return {
      success: true,
      message: 'Manual Task options retrieved successfully',
      data,
    };
  }

  // Its own permission rather than custom-task.create: that one lets an
  // operator run the routes an admin registered for them, while this one
  // lets them send an AMR anywhere at all. Granting the first should not
  // quietly grant the second.
  //
  // Opening the form and sending from it are separate codes, as everywhere
  // else — and they have to be, since a create whose matching read was
  // not granted is stripped by resolveGrantedPermissions.
  @Post('manual')
  @Permissions('manual-task.create')
  @ApiOperation({
    summary:
      'Send an AMR along a route built by hand. Same bin rules and same history as a registered Custom Task',
  })
  async releaseManual(
    @Body() dto: ReleaseManualTaskDto,
    @CurrentUser() user: AuthRequestUser,
  ) {
    const data = await this.releaseManualTaskUseCase.execute(
      dto.routes,
      dto.modelCodeProcessId,
      user.userId,
      dto.robotId,
    );
    return { success: true, message: 'Manual Task submitted', data };
  }

  @Get('runs')
  @Permissions('custom-task.read')
  @ApiOperation({
    summary:
      'History of Custom Tasks actually sent to RCS, newest first, with their live status (page, limit, search, status, date, sortBy, sortOrder) — the All Tasks > Custom Tasks page',
  })
  async runs(@Query() query: CustomTaskRunQueryDto) {
    const data = await this.getCustomTaskRunsUseCase.execute(query);
    return {
      success: true,
      message: 'Custom Task runs retrieved successfully',
      data,
    };
  }

  @Patch('runs/:id/cancel')
  @Permissions('custom-task.update')
  @ApiOperation({
    summary:
      'Cancel a pending or in-progress Custom Task run. Marks it cancelled in our own database only — RCS exposes no cancel endpoint here, so the robot is not stopped',
  })
  async cancelRun(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.cancelCustomTaskRunUseCase.execute(id);
    return { success: true, message: 'Custom Task cancelled', data };
  }

  @Get('mine')
  @Permissions('custom-task.read')
  @ApiOperation({
    summary:
      "Control Tasks registered to the signed-in operator — the Custom Task picker. Must stay above @Get('lookup/:code') so 'mine' is not read as a code",
  })
  async mine(@CurrentUser() user: AuthRequestUser) {
    const data = await this.getMyControlTasksUseCase.execute(user.userId);
    return {
      success: true,
      message: 'Assigned Control Tasks retrieved successfully',
      data,
    };
  }

  @Get('lookup/:code')
  @Permissions('custom-task.read')
  @ApiOperation({
    summary:
      'Resolve a scanned code into the task order that would be sent (read-only)',
  })
  async lookup(@Param('code') code: string) {
    const data = await this.lookupCustomTaskUseCase.execute(code);
    return {
      success: true,
      message: 'Custom Task retrieved successfully',
      data,
    };
  }

  @Post('release')
  @Permissions('custom-task.create')
  @ApiOperation({
    summary: 'Send the scanned Control Task to RCS as a task order',
  })
  async release(
    @Body() dto: ReleaseCustomTaskDto,
    @CurrentUser() user: AuthRequestUser,
  ) {
    const data = await this.releaseCustomTaskUseCase.execute(
      dto.code,
      user.userId,
    );
    return { success: true, message: 'Custom Task submitted', data };
  }
}
