"""Order a real worker ahead of PostgreSQL in a disposable project."""
def check_cold_start(compose):
    import time
    compose('stop','db')
    compose('up','-d','--no-deps','reminders')
    for i in range(20):
        logs = compose('logs','--no-color','reminders',capture_output=True,text=True).stdout
        if 'Waiting for worker database readiness' in logs:
            break
        time.sleep(1)
    else:
        raise RuntimeError('Did not observe worker waiting for PostgreSQL')
    compose('up','--wait','db')
    for i in range(45):
        logs = compose('logs','--no-color','reminders',capture_output=True,text=True).stdout
        if 'due reminder(s)' in logs:
            break
        time.sleep(1)
    else:
        raise RuntimeError('Worker did not recover after PostgreSQL startup')
    import subprocess
    cid = compose('ps','-q','reminders',capture_output=True,text=True).stdout.strip()
    if subprocess.check_output(['docker','inspect','-f','{{.RestartCount}}',cid],text=True).strip()!='0':
        raise RuntimeError('Worker restarted during database startup')
    compose('stop','reminders')
    print('Worker tolerated delayed PostgreSQL startup without restarting')
