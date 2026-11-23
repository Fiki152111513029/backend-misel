import { Module } from '@nestjs/common';
import { GroupLineController } from './controllers/group-line.controller';
import { GROUP_LINES_REPOSITORY } from './repositories/group-line-repository.interface';
import { GroupLineRepository } from './repositories/group-line.repository';
import { CreateGroupLineUseCase } from './use-cases/create-group-line.use-case';
import { DeleteGroupLineUseCase } from './use-cases/delete-group-line.use-case';
import { GetGroupLineUseCase } from './use-cases/get-group-line.use-case';
import { GetGroupLinesUseCase } from './use-cases/get-group-lines.use-case';
import { UpdateGroupLineUseCase } from './use-cases/update-group-line.use-case';

@Module({
  controllers: [GroupLineController],
  providers: [
    { provide: GROUP_LINES_REPOSITORY, useClass: GroupLineRepository },
    CreateGroupLineUseCase,
    GetGroupLinesUseCase,
    GetGroupLineUseCase,
    UpdateGroupLineUseCase,
    DeleteGroupLineUseCase,
  ],
  exports: [GROUP_LINES_REPOSITORY],
})
export class GroupLinesModule {}
