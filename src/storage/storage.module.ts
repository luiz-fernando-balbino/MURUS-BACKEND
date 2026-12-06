import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/** Único ponto da aplicação que conhece o disco de armazenamento. */
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
