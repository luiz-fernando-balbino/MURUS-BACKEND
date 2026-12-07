import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvVars } from '../config/env.validation';
import { AuthController } from './auth.controller';
import { UsersStore } from './users.store';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: UsersStore,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvVars, true>) =>
        new UsersStore(config.get('USERS_FILE', { infer: true })),
    },
  ],
  exports: [UsersStore],
})
export class AuthModule {}
