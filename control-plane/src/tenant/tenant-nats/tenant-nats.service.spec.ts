import { Test, TestingModule } from '@nestjs/testing';
import { TenantNatsService } from './tenant-nats.service';

describe('TenantNatsService', () => {
  let service: TenantNatsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [TenantNatsService],
    }).compile();

    service = module.get<TenantNatsService>(TenantNatsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
